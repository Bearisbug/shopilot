"use client";

// 工作台共用：URL 状态、查询键、显示用的小组件与文案。
import { type InfiniteData, type QueryClient, queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { TimerIcon, TriangleAlertIcon, WifiOffIcon } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Fragment, useId, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { CARD_ACTION_LABEL } from "@/contracts/cards";
import type { BuyerPanel, ConversationDetail, ConversationList, ConversationListItem, ConvView, DraftCardItem, DraftCitationItem, HandlingState, ProductCardInfo, SendBody, SendResult, ShopProducts, Stage } from "@/contracts/conversations";
import { Avatar as AvatarRoot, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { useCan } from "@/hooks/use-me";
import { api, ApiError, errorText, newKey } from "@/lib/api";
import { closeDialog, opensDialog, pushDialog, replaceInPlace } from "@/lib/dialog-history";
import { cn } from "@/lib/utils";

export const VIEW_LABEL: Record<ConvView, string> = { queue: "待认领", ai: "AI 草稿", mine: "我处理中", team: "他人处理中", done: "已结束" };
export const STAGE_LABEL: Record<Stage, string> = { presale: "售前", insale: "售中", aftersale: "售后", unknown: "未确认" };
export const STATE_LABEL: Record<HandlingState, string> = { bot: "AI 接待中", awaiting_human: "待认领", human: "处理中", closed: "已结束" };
export const HANDOFF_LABEL: Record<string, string> = {
  keyword: "命中转人工关键词",
  low_confidence: "AI 置信度低",
  non_text: "非文本消息",
  model_error: "模型出错",
  timeout: "模型超时",
  send_failed: "发送失败",
  human_request: "买家要求人工",
  policy: "超出 AI 可处理范围",
  quota: "出稿用量已满",
  manual: "人工转交",
  shop_off: "店铺未开 AI",
  shadow: "影子模式",
  platform_human: "平台后台已有人回复",
  card: "经验卡要求转人工",
};
export const LANG_LABEL: Record<string, string> = { ms: "马来语", en: "英语", th: "泰语", vi: "越南语", id: "印尼语", tl: "菲律宾语", zh: "中文" };

const isGone = (e: unknown) => e instanceof ApiError && e.status === 404;
// 页面在后台时暂停；确认 404（会话看不到了）后停止轮询，换一个会话是另一个查询，照常轮询
const POLL = (ms: number) => (query: { state: { error: unknown } }) => ((typeof document !== "undefined" && document.visibilityState === "hidden") || isGone(query.state.error) ? false : ms);

const conversationQuery = (id: string) => queryOptions({ queryKey: ["conversation", id], queryFn: () => api.get<ConversationDetail>(`/api/v1/conversations/${id}`) });
const buyerQuery = (id: string) => queryOptions({ queryKey: ["conversation", id, "buyer"], queryFn: () => api.get<BuyerPanel>(`/api/v1/conversations/${id}/buyer`) });

export function useConversation(id: string) {
  return useQuery({ ...conversationQuery(id), refetchInterval: POLL(2_000) });
}

export function useBuyer(id: string) {
  return useQuery({ ...buyerQuery(id), refetchInterval: POLL(10_000) });
}

/** 悬停、聚焦或按下会话行时先取详情与买家侧栏，点开时多半已经到了；缓存还新鲜就不重取 */
export function prefetchConversation(qc: QueryClient, id: string) {
  void qc.prefetchQuery(conversationQuery(id));
  void qc.prefetchQuery(buyerQuery(id));
}

/** 本店在售商品目录：按店铺存 5 分钟，「商品」页签与预取共用这一份；priority 只在预取时给 "low" */
export const shopProductsQuery = (shopId: string, priority?: RequestPriority) =>
  queryOptions({ queryKey: ["shop-products", shopId], queryFn: () => api.get<ShopProducts>(`/api/v1/shops/${shopId}/products`, { priority }), staleTime: 5 * 60_000 });

/**
 * 准备点开「商品」页签时先取本店目录，点开时沿用同一次读取；目录还新鲜或正在取就不再发。
 * 这个会话不能列商品（没有权限、平台不支持）时不取；上一次没取到也不再试，这一次失败也不自动重试，都留给点开后的读取
 */
export function prefetchShopProducts(qc: QueryClient, d: ConversationDetail) {
  if (!d.capabilities.productCard.enabled) return;
  const q = shopProductsQuery(d.conversation.shop.id, "low");
  if (qc.getQueryState(q.queryKey)?.status === "error") return;
  void qc.prefetchQuery({ ...q, retry: false });
}

/** 会话列表缓存里的这一行：详情还没到时，会话头先用它占位 */
export function listItemFor(qc: QueryClient, id: string): ConversationListItem | undefined {
  for (const [, data] of qc.getQueriesData<InfiniteData<ConversationList>>({ queryKey: ["conversations"] })) {
    for (const page of data?.pages ?? []) {
      const hit = page.items.find((x) => x.id === id);
      if (hit) return hit;
    }
  }
  return undefined;
}

// 点下会话行到新会话的路由就位之间，旧会话会停在原处（路由载荷要一次往返）：先记下点的是哪一行，工作台立刻换成它的占位。
// from 是点击时选中的会话；地址一离开 from（到了目标或别处）就清掉
type PendingOpen = { item: ConversationListItem; from: string | null };
let pendingOpen: PendingOpen | null = null;
const pendingListeners = new Set<() => void>();
export function setPendingOpen(next: PendingOpen | null) {
  pendingOpen = next;
  for (const l of pendingListeners) l();
}
export function usePendingOpen() {
  return useSyncExternalStore(
    (cb) => {
      pendingListeners.add(cb);
      return () => pendingListeners.delete(cb);
    },
    () => pendingOpen,
    () => null,
  );
}

/** 「获取中」的商品卡每 2 秒查一次进度；没有获取中的就停（会话详情的 2 秒轮询照常） */
export function useProductProgress(id: string, ids: string[]) {
  const key = ids.join(",");
  return useQuery({
    queryKey: ["conversation", id, "products", key],
    queryFn: () => api.get<{ products: Record<string, ProductCardInfo> }>(`/api/v1/conversations/${id}/products?ids=${encodeURIComponent(key)}`),
    enabled: ids.length > 0,
    refetchInterval: (query) => (query.state.data && !Object.values(query.state.data.products).some((p) => p.state === "loading") ? false : POLL(2_000)(query)),
  });
}

export const listPoll = POLL(3_000);

// 只有浏览器读的参数：换它们不用服务端重出页面
const CLIENT_ONLY = new Set(["side"]);

/**
 * 工作台的查询参数（view、platform、shop、dialog、panel）读写；参数微调用 replace（INT-020）。
 * 只改 CLIENT_ONLY 里的参数（右栏页签 side）时原地换地址，选中项不等服务端。
 * push 只新增参数、原有参数一个没动时，是在当前会话上打开弹层、抽屉或订单侧栏（含侧栏里再开一层）：压一条带来源标记的历史；
 * 改掉或去掉了原有参数的照常 push。replace 只有正好回到打开前的地址（关弹层、关抽屉）才后退一步，
 * 筛选、页签等其余改动换地址（见 lib/dialog-history）
 */
export function useWbParams() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const set = (patch: Record<string, string | null>, mode: "push" | "replace" = "replace") => {
    const local = mode === "replace" && Object.keys(patch).every((k) => CLIENT_ONLY.has(k));
    // 原地换地址时以地址栏为准：连点时上一次的地址可能还没回到 params，这样跟随最后一次
    const cur = new URLSearchParams(local ? window.location.search : params.toString());
    const next = new URLSearchParams(cur);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "") next.delete(k);
      else next.set(k, v);
    }
    const qs = next.toString();
    const path = local ? window.location.pathname : pathname;
    const url = qs ? `${path}?${qs}` : path;
    if (local) closeDialog(url, replaceInPlace);
    else if (mode === "replace") closeDialog(url, (u) => router.replace(u, { scroll: false }));
    else if (opensDialog(cur, next)) pushDialog(url);
    else router.push(url, { scroll: false });
  };
  /** 切换会话、返回列表（不传会话 id）时保留列表筛选，去掉弹层、抽屉和它们带的订单、售后单、发票：这些只属于当前买家 */
  const hrefFor = (conversationId?: string) => {
    const next = new URLSearchParams(params.toString());
    for (const k of ["dialog", "panel", "orderDetail", "order", "afterSale", "invoice"]) next.delete(k);
    const qs = next.toString();
    return `/wb${conversationId ? `/${conversationId}` : ""}${qs ? `?${qs}` : ""}`;
  };
  return { params, set, hrefFor };
}

export { PlatformBadge as PlatformTag } from "@/components/common/platform-badge";

/** 会话栏里时间线、草稿卡、输入区共用的量宽：左右各留 12px（md 起 16px），宽屏上限 62rem 并居中，三者左右边对齐 */
export const PANE_MEASURE = "mx-auto w-[calc(100%-1.5rem)] max-w-[62rem] md:w-[calc(100%-2rem)]";

// 工作台的状态色（REQ-OPS-003）：浅彩底配同色字，取后台色板的 soft 与 text 两档，亮暗两种模式各有取值。
// 蓝 = 本方处理中，青 = AI，琥珀 = 买家在等，红 = 超时或出错，中性 = 其余
const TONE = {
  blue: "bg-(--semantic-color-dashboard-blue-soft) text-(--semantic-color-dashboard-blue-text)",
  cyan: "bg-(--semantic-color-dashboard-cyan-soft) text-(--semantic-color-dashboard-cyan-text)",
  amber: "bg-(--semantic-color-dashboard-amber-soft) text-(--semantic-color-dashboard-amber-text)",
  red: "bg-(--aui-danger-soft) text-destructive",
  neutral: "bg-muted text-foreground/75",
} as const;
export type Tone = keyof typeof TONE;

/** 状态小签：一行、不折字；放不下时整签换行，由所在的行决定 */
export function Tag({ tone = "neutral", className, ...props }: React.ComponentProps<"span"> & { tone?: Tone }) {
  return <span className={cn("inline-flex h-5 max-w-full min-w-0 shrink-0 items-center gap-1 rounded-sm px-1.5 text-xs font-medium whitespace-nowrap [&>svg]:size-3.5 [&>svg]:shrink-0", TONE[tone], className)} {...props} />;
}

/** AI 的内容统一用青色标出：草稿、影子回复、AI 发出的消息 */
export function AiTag({ className }: { className?: string }) {
  return <Tag tone="cyan" className={cn("font-semibold", className)}>AI</Tag>;
}

/**
 * 草稿依据（REQ-KB-006）：「依据：问答「…」、《A》」，只给成员看。
 * 能管理知识库的成员（knowledge.manage）点开在新标签打开问答或资料抽屉；问答已下架或删除、资料已删除、或没有知识库权限时只显示名字
 */
export function Citations({ items, className }: { items: DraftCitationItem[]; className?: string }) {
  const can = useCan();
  if (items.length === 0) return null;
  const canOpen = can("knowledge.manage");
  return (
    <p className={cn("text-xs text-muted-foreground [overflow-wrap:anywhere]", className)}>
      依据：
      {items.map((c, i) => {
        const qa = c.kind === "qa";
        const label = qa ? `问答「${c.name}」` : `《${c.name}》`;
        return (
          <Fragment key={`${c.kind}:${c.qaId ?? c.documentId}`}>
            {i > 0 && "、"}
            {c.available && canOpen ? (
              <a href={qa ? `/knowledge?tab=qa&qa=${c.qaId}` : `/knowledge?tab=docs&doc=${c.documentId}`} target="_blank" rel="noopener" className="focus-ring rounded-sm font-medium text-(--semantic-color-text-link)">
                {label}
                <span className="sr-only">（在新标签打开）</span>
              </a>
            ) : (
              <span className="text-foreground">
                {label}
                {!c.available && (qa ? <span className="text-muted-foreground">（已下架）</span> : <span className="sr-only">（资料已删除）</span>)}
              </span>
            )}
          </Fragment>
        );
      })}
    </p>
  );
}

/** 「按卡建工单」预填的工单说明：卡标题，后接模型写的要跟进什么（与自动模式 AI 建单的描述一致） */
export const cardTicketNote = (c: Pick<DraftCardItem, "title" | "ticketSummary">) => (c.ticketSummary ? `${c.title}：${c.ticketSummary}` : c.title);

/**
 * 草稿用到的经验卡（REQ-KB-012）：「经验卡：「标题」 · 第 n 步」，按分支转人工或建工单时后面写动作；「看理由」展开模型写的用卡理由。
 * 管理员与组长点标题新标签打开知识库里的这张卡；员工只显示文字；卡已下架或删除时标「已下架」、不能点开。
 */
export function DraftCardLine({ card, className }: { card: DraftCardItem | null; className?: string }) {
  const can = useCan();
  const [open, setOpen] = useState(false);
  const reasonId = useId();
  if (!card) return null;
  const label = `「${card.title}」`;
  return (
    <div className={cn("text-xs text-muted-foreground [overflow-wrap:anywhere]", className)}>
      <p>
        经验卡：
        {!card.archived && card.cardId && can("knowledge.manage") ? (
          <a href={`/knowledge?tab=cards&card=${card.cardId}`} target="_blank" rel="noopener" className="focus-ring rounded-sm font-medium text-(--semantic-color-text-link)">
            {label}
            <span className="sr-only">（在新标签打开）</span>
          </a>
        ) : (
          <span className="text-foreground">
            {label}
            {card.archived && <span className="text-muted-foreground">（已下架）</span>}
          </span>
        )}
        {" · "}第 <span className="tabular-nums">{card.step}</span> 步{card.action !== "continue" && ` · 按卡${CARD_ACTION_LABEL[card.action]}`}
        {card.reason && (
          <button type="button" aria-expanded={open} aria-controls={reasonId} onClick={() => setOpen(!open)} className="focus-ring ml-1.5 rounded-sm font-medium text-(--semantic-color-text-link)">
            {open ? "收起理由" : "看理由"}
          </button>
        )}
      </p>
      {card.reason && (
        <p id={reasonId} hidden={!open} className="mt-1">
          用卡理由：{card.reason}
        </p>
      )}
    </div>
  );
}

/** 买家头像：平台给了地址就显示图片，没有、加载中或加载失败（TikTok 的 CDN 链接会过期）时显示名字首字。名字已在旁边写出，头像本身对读屏隐藏 */
export function Avatar({ name, src, className }: { name: string; src?: string | null; className?: string }) {
  const ch = Array.from(name.trim())[0]?.toUpperCase() ?? "?";
  const tones = [
    "bg-(--semantic-color-dashboard-blue-soft) text-(--semantic-color-dashboard-blue-text)",
    "bg-(--semantic-color-dashboard-purple-soft) text-(--semantic-color-dashboard-purple-text)",
    "bg-(--semantic-color-dashboard-teal-soft) text-(--semantic-color-dashboard-teal-text)",
    "bg-(--semantic-color-dashboard-orange-soft) text-(--semantic-color-dashboard-orange-text)",
    "bg-(--semantic-color-dashboard-pink-soft) text-(--semantic-color-dashboard-pink-text)",
  ];
  const tone = tones[(ch.charCodeAt(0) + name.length) % tones.length];
  return (
    <AvatarRoot aria-hidden="true" className={cn("size-8 after:hidden", className)}>
      {src && <AvatarImage src={src} alt="" referrerPolicy="no-referrer" />}
      <AvatarFallback className={cn("text-xs font-semibold", tone)}>{ch}</AvatarFallback>
    </AvatarRoot>
  );
}

export function waitText(sec: number | null): string {
  if (sec === null) return "";
  if (sec < 60) return "不到 1 分钟";
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m} 分钟`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} 小时${m % 60 ? ` ${m % 60} 分` : ""}`;
  return `${Math.floor(h / 24)} 天`;
}

/** 前缀接时长：不到 1 分钟时前缀与「不到」之间不留空格（「剩不到 1 分钟」） */
function withDuration(prefix: string, sec: number): string {
  return sec < 60 ? `${prefix}不到 1 分钟` : `${prefix} ${waitText(sec)}`;
}

/** 列表行的等待时长：「等待不到 1 分钟」「等 4 分钟」 */
export function waitedText(sec: number): string {
  return sec < 60 ? "等待不到 1 分钟" : `等 ${waitText(sec)}`;
}

export function remainText(iso: string | null, now: number): string {
  if (!iso) return "";
  const ms = new Date(iso).getTime() - now;
  if (ms < 0) return withDuration("超时", Math.floor(-ms / 1000));
  return withDuration("剩", Math.floor(ms / 1000));
}

/** 买家等了多久：平时只写字，过了接待时限的一半转琥珀，超时用红底签。会话占位与真实会话头共用 */
export function WaitNote({ sec, overdue, late = false }: { sec: number; overdue: boolean; late?: boolean }) {
  const text = `${sec < 60 ? "买家等待不到 1 分钟" : `买家已等 ${waitText(sec)}`}${overdue ? "，超过接待时限" : ""}`;
  if (overdue)
    return (
      <Tag tone="red">
        <TriangleAlertIcon aria-hidden="true" />
        {text}
      </Tag>
    );
  return (
    <span className={cn("inline-flex items-center gap-1 font-medium whitespace-nowrap", late ? "text-(--semantic-color-dashboard-amber-text)" : "text-foreground")}>
      <TimerIcon className="size-3.5 shrink-0" aria-hidden="true" />
      {text}
    </span>
  );
}

// ── 回复输入框的内容：按会话存进 sessionStorage，输入框卸载（改派、认领冲突、刷新）后不丢 ──

const replyKey = (id: string) => `wb-reply:${id}`;
const replyListeners = new Set<() => void>();
const subscribeReply = (cb: () => void) => {
  replyListeners.add(cb);
  return () => {
    replyListeners.delete(cb);
  };
};

export function readReply(id: string): string {
  return sessionStorage.getItem(replyKey(id)) ?? "";
}

export function writeReply(id: string, text: string) {
  if (text) sessionStorage.setItem(replyKey(id), text);
  else sessionStorage.removeItem(replyKey(id));
  replyListeners.forEach((l) => l());
}

export function useReplyText(id: string): [string, (text: string) => void] {
  const text = useSyncExternalStore(subscribeReply, () => readReply(id), () => "");
  return [text, (t) => writeReply(id, t)];
}

/**
 * 发送等结果期间盯着这个会话存的回复：只要有一次写入后存的字和提交的那段（sent，已去首尾空白）不同，就算改过，
 * 之后清空重写、改成别的再改回同一句也算；只增减首尾空白不算。别的会话的写入不影响结论。
 * 只在一次发送期间存在：有了结果（或放弃）后调 stop() 解除监听
 */
export function watchReply(id: string, sent: string): { edited: () => boolean; stop: () => void } {
  let edited = false;
  const stop = subscribeReply(() => {
    if (readReply(id).trim() !== sent) edited = true;
  });
  return { edited: () => edited, stop };
}

/** 把焦点交给回复输入框，光标放到末尾（TC-CONV-010）；等本帧渲染完再聚焦 */
export function focusReply() {
  requestAnimationFrame(() => {
    const el = document.getElementById("wb-reply");
    if (!(el instanceof HTMLTextAreaElement)) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  });
}

/** 已有数据时轮询失败：不替换内容，只给一条提示与「重试」 */
export function PollErrorBar({ onRetry, className }: { onRetry: () => void; className?: string }) {
  return (
    <div role="status" className={cn("flex items-center gap-2 rounded-md bg-(--aui-warning-soft) py-1 pr-1 pl-3 text-xs", className)}>
      <WifiOffIcon className="size-3.5 shrink-0 text-(--aui-warning)" aria-hidden="true" />
      <span className="min-w-0 flex-1">连接中断，正在重试；下面显示的是断开前的内容。</span>
      <Button variant="ghost" size="xs" className="shrink-0" onClick={onRetry}>
        重试
      </Button>
    </div>
  );
}

/** 物流轨迹里时间最新的一条（平台返回的顺序不可靠，不取 events[0]） */
export function latestEvent<T extends { at: string }>(events: T[]): T | null {
  return events.reduce<T | null>((a, b) => (!a || new Date(b.at) > new Date(a.at) ? b : a), null);
}

/** 认领或发送撞上 409「已被 X 认领」时记下胜者：员工随后看不到这个会话（§10），对话栏据此说明去向 */
export function rememberClaimLost(qc: QueryClient, id: string, e: unknown) {
  const by = e instanceof ApiError && e.status === 409 ? (e.problem.extra?.claimedBy as { name?: string } | undefined)?.name : undefined;
  if (by) qc.setQueryData(["claim-lost", id], by);
}

/** 发送：成功后刷新会话与列表；409 时提示并刷新（会话已被他人认领或已结束）；502 / 504 时失败消息留在时间线上可重试 */
export function useSend(detail: ConversationDetail) {
  const qc = useQueryClient();
  const id = detail.conversation.id;
  return useMutation({
    mutationFn: (body: Omit<SendBody, "clientRequestId"> & { clientRequestId?: string }) =>
      api.post<SendResult>(`/api/v1/conversations/${id}/messages`, { clientRequestId: body.clientRequestId ?? newKey(), ...body }),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["conversation", id] });
      qc.invalidateQueries({ queryKey: ["conversations"] });
      qc.invalidateQueries({ queryKey: ["nav-summary"] });
    },
    onError: (e) => {
      rememberClaimLost(qc, id, e);
      toast.error(e instanceof ApiError && e.status === 409 ? "没有发出" : "发送失败", { description: errorText(e) });
    },
  });
}
