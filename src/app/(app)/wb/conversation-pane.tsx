"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronLeftIcon, ChevronRightIcon, CircleCheckIcon, ClipboardListIcon, CopyIcon, EllipsisIcon, GraduationCapIcon, HandIcon, ImagePlusIcon, InfoIcon, LoaderCircleIcon, MessageSquareOffIcon, PanelRightIcon, SearchIcon, TriangleAlertIcon, UserMinusIcon, UserPlusIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { LEARNING_MESSAGES_MAX } from "@/contracts/cards";
import type { BuyerOrder, ConversationDetail, DraftItem, MessageItem, ProductCardInfo } from "@/contracts/conversations";
import { PersonAvatar } from "@/components/common/person-avatar";
import { ErrorState } from "@/components/shell/page";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state-clean";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useMe } from "@/hooks/use-me";
import { api, ApiError, errorText } from "@/lib/api";
import { inTz } from "@/lib/format";
import { sellerOrderUrl } from "@/lib/seller-center";
import { cn } from "@/lib/utils";
import { Composer, DraftCard, type EditingDraft } from "./composer";
import { ConversationPlaceholder } from "./conversation-placeholder";
import { ConversationSearch } from "./conversation-search";
import { LearningBar, useLearnedMessages } from "./learning-bar";
import { Timeline } from "./timeline";
import { useHistoryTranslations } from "./use-history-translations";
import { focusReply, HANDOFF_LABEL, listItemFor, PANE_MEASURE, PlatformTag, PollErrorBar, readReply, rememberClaimLost, Tag, type Tone, useBuyer, useConversation, useProductProgress, useReplyText, useWbParams, WaitNote, writeReply } from "./wb-shared";

export function ConversationPane({ id }: { id: string }) {
  const q = useConversation(id);
  const buyer = useBuyer(id);
  const me = useMe();
  const tz = me.data?.active.timezone ?? "Asia/Kuala_Lumpur";
  const qc = useQueryClient();
  const [older, setOlder] = useState<MessageItem[]>([]);
  const { rememberPage, translate } = useHistoryTranslations(id, setOlder);
  const [olderHasMore, setOlderHasMore] = useState<boolean | null>(null);
  const [olderProducts, setOlderProducts] = useState<Record<string, ProductCardInfo>>({});
  const [olderCardOrders, setOlderCardOrders] = useState<BuyerOrder[]>([]);
  const [editing, setEditing] = useState<EditingDraft>(null);
  const [replacing, setReplacing] = useState<DraftItem | null>(null);
  // 提交学习的选择模式：null = 不在选择；临时状态，不进地址（INT-007）
  const [learnPicked, setLearnPicked] = useState<ReadonlySet<string> | null>(null);
  const learned = useLearnedMessages(id);
  // 会话内搜索：生效的关键词（标色用）、要跳到的消息、是否正在往前加载去找目标
  const [searching, setSearching] = useState(false);
  const [highlight, setHighlight] = useState("");
  const [focusMsg, setFocusMsg] = useState<{ id: string; seq: number } | null>(null);
  const [revealing, setRevealing] = useState(false);
  const jumpSeq = useRef(0);
  const moreActions = useRef<HTMLButtonElement>(null);
  // 拖文件进对话栏：输入框在时由它登记接收函数；不能发送时为 null，不接收
  const dropTarget = useRef<((files: File[]) => void) | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const cards: Record<string, ProductCardInfo> = { ...olderProducts, ...q.data?.products };
  const progress = useProductProgress(
    id,
    Object.keys(cards)
      .filter((k) => cards[k].state === "loading")
      .sort(),
  );

  const loadOlder = useMutation({
    mutationFn: (before: string) => api.get<ConversationDetail>(`/api/v1/conversations/${id}?before=${before}`),
    onSuccess: (d, before) => {
      if (d.conversation.shop.platform === "shopee") rememberPage(before, d.messages);
      // 搜索往前找目标与滚到顶自动加载可能取到同一页，按 id 去重
      setOlder((prev) => {
        const have = new Set(prev.map((m) => m.id));
        return [...d.messages.filter((m) => !have.has(m.id)), ...prev];
      });
      setOlderHasMore(d.hasMore);
      setOlderProducts((prev) => ({ ...prev, ...d.products }));
      setOlderCardOrders((prev) => [...prev, ...d.cardOrders]);
    },
  });
  const retry = useMutation({
    mutationFn: (messageId: string) => api.post(`/api/v1/conversations/${id}/messages/${messageId}/retry`, {}),
    onSettled: () => qc.invalidateQueries({ queryKey: ["conversation", id] }),
    onError: (e) => toast.error("重试没有成功", { description: errorText(e) }),
  });

  // 改后发送：把草稿放进输入框；输入框里原有的字先存进 editing.before，「不改了」时放回去
  const beginEdit = (x: DraftItem) => {
    setEditing({ id: x.id, before: readReply(id) });
    writeReply(id, x.text);
  };
  const startEdit = (x: DraftItem) => {
    const current = readReply(id).trim();
    if (current && current !== x.text.trim()) setReplacing(x);
    else {
      beginEdit(x);
      focusReply();
    }
  };

  // 详情没到：和点下列表行时的占位一样（会话头用列表这一行），两段之间不换样子
  if (q.isPending) return <ConversationPlaceholder item={listItemFor(qc, id)} />;
  // 会话看不到了（404）才换成说明页；其他错误在已有数据时只提示、不替换内容
  const gone = q.error instanceof ApiError && q.error.status === 404;
  if (gone || !q.data) {
    return (
      <section className="flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center bg-background p-6">
        {gone ? (
          <Gone id={id} lostTo={qc.getQueryData<string>(["claim-lost", id])} wasMine={!!q.data && q.data.conversation.claimedBy?.id === me.data?.active.membershipId} />
        ) : (
          <div className="w-full max-w-md rounded-xl bg-card px-4 shadow-field">
            <ErrorState error={q.error} onRetry={() => q.refetch()} />
          </div>
        )}
      </section>
    );
  }

  const d = q.data;
  const recentIds = new Set(d.messages.map((m) => m.id));
  const messages = [...older.filter((m) => !recentIds.has(m.id)), ...d.messages];
  const hasMore = olderHasMore ?? d.hasMore;

  /** 跳到某条消息：还没加载就一页页往前加载直到找到；连跳时只算最后一次 */
  const jumpTo = async (messageId: string) => {
    const seq = ++jumpSeq.current;
    let found = messages.some((m) => m.id === messageId);
    let oldest = messages[0]?.id;
    let more = hasMore;
    if (!found) setRevealing(true);
    try {
      while (!found && more && oldest) {
        const page = await loadOlder.mutateAsync(oldest);
        if (seq !== jumpSeq.current) return;
        found = page.messages.some((m) => m.id === messageId);
        more = page.hasMore;
        oldest = page.messages[0]?.id;
      }
    } catch {
      // 时间线顶部已显示「更早的消息没加载出来」与重试
      return;
    } finally {
      if (seq === jumpSeq.current) setRevealing(false);
    }
    if (found && seq === jumpSeq.current) setFocusMsg({ id: messageId, seq });
  };
  const closeSearch = () => {
    jumpSeq.current++;
    setSearching(false);
    setHighlight("");
    setRevealing(false);
    // 搜索栏卸下后焦点掉到页面上，交回当前看得见的入口：宽栏是「在会话中搜索」；窄栏它收进了菜单，回到「更多操作」。
    // 焦点已经在别的控件上（点的就是入口本身、菜单关闭后已回到触发按钮）就不动
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active && active !== document.body) return;
      [document.getElementById("wb-search-toggle"), moreActions.current].find((el) => el?.getClientRects().length)?.focus();
    });
  };

  // 拖进来的是文件、输入框也在时才显示遮罩；进出子元素会成对触发 enter / leave，按层数计
  const dragHasFiles = (e: React.DragEvent) => dropTarget.current !== null && e.dataTransfer.types.includes("Files");
  const drop = {
    onDragEnter: (e: React.DragEvent) => {
      if (!dragHasFiles(e)) return;
      e.preventDefault();
      dragDepth.current++;
      setDragging(true);
    },
    onDragOver: (e: React.DragEvent) => {
      if (!dragHasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    },
    onDragLeave: () => {
      if (dragDepth.current === 0) return;
      dragDepth.current--;
      if (dragDepth.current === 0) setDragging(false);
    },
    onDrop: (e: React.DragEvent) => {
      dragDepth.current = 0;
      setDragging(false);
      if (!dragHasFiles(e)) return;
      e.preventDefault();
      dropTarget.current?.(Array.from(e.dataTransfer.files));
    },
  };
  // 还在获取中的商品卡用进度查询的结果
  const products = Object.fromEntries(Object.entries(cards).map(([k, v]) => [k, v.state === "loading" ? (progress.data?.products[k] ?? v) : v]));
  const reviewDraft = !learnPicked && d.conversation.handlingState !== "closed" && d.draft?.id !== editing?.id ? d.draft : null;
  // 卡片引用的订单先放，买家右栏的订单（带售后）后放、同号时覆盖
  const ordersById = new Map<string, BuyerOrder>([...olderCardOrders, ...d.cardOrders, ...(buyer.data?.orders ?? [])].map((o) => [o.externalOrderId, o]));

  return (
    <section aria-label={`与 ${d.conversation.buyerName} 的会话`} className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-background" {...drop}>
      <Header d={d} tz={tz} canSendDraft={!!reviewDraft && d.permissions.canSend && d.conversation.canReply} learning={learnPicked !== null} onLearn={() => setLearnPicked(learnPicked ? null : new Set())} searching={searching} onSearch={() => (searching ? closeSearch() : setSearching(true))} moreRef={moreActions} />
      {searching && <ConversationSearch conversationId={id} revealing={revealing} onJump={jumpTo} onQuery={setHighlight} onClose={closeSearch} />}
      {q.isError && <PollErrorBar className={cn(PANE_MEASURE, "mt-2 shrink-0")} onRetry={() => q.refetch()} />}
      {/* 时间线至少留视口高度的 22%（4.5rem 到 10rem 之间）：草稿、附件、输入区再高也不把会话挤没，放不下的部分在下面的回复区里滚动 */}
      <div className="flex min-h-[clamp(4.5rem,22dvh,10rem)] flex-1 flex-col">
        <Timeline
          key={id}
          conversationId={id}
          messages={messages}
          onTranslate={d.conversation.shop.platform === "shopee" && !revealing ? translate : undefined}
          shadowDrafts={d.shadowDrafts}
          ordersById={ordersById}
          products={products}
          platform={d.conversation.shop.platform}
          tz={tz}
          hasMore={hasMore}
          loadingMore={loadOlder.isPending || revealing}
          loadError={loadOlder.isError}
          onLoadMore={() => messages[0] && loadOlder.mutate(messages[0].id)}
          highlight={searching ? highlight : ""}
          focus={focusMsg}
          onRetry={(mid) => retry.mutate(mid)}
          retryingId={retry.isPending ? (retry.variables ?? null) : null}
          orderUrl={(orderNo) => sellerOrderUrl(d.conversation.shop, orderNo)}
          submitted={learned}
          select={
            learnPicked
              ? {
                  picked: learnPicked,
                  full: learnPicked.size >= LEARNING_MESSAGES_MAX,
                  toggle: (mid) =>
                    setLearnPicked((cur) => {
                      const next = new Set(cur);
                      if (next.has(mid)) next.delete(mid);
                      else if (next.size < LEARNING_MESSAGES_MAX) next.add(mid);
                      return next;
                    }),
                }
              : undefined
          }
        />
      </div>
      {/* 回复区：草稿卡与输入区各占一块、按内容定高，谁也不压缩谁。会话头和时间线的最小高度之外放不下时（手机键盘弹起、横屏）在本区内滚动。
          外层倒序排列，滚动位置贴底：视口高度变化时输入框和发送留在原处，草稿往上滚着看（TC-CONV-095） */}
      <div className="flex min-h-0 flex-col-reverse overflow-x-hidden overflow-y-auto overscroll-contain [scrollbar-color:var(--semantic-color-border-control)_transparent] [scrollbar-width:thin]">
        <div className="flex shrink-0 flex-col">
          {learnPicked ? (
            <LearningBar conversationId={id} picked={learnPicked} onCancel={() => setLearnPicked(null)} onDone={() => setLearnPicked(null)} />
          ) : (
            <>
              {reviewDraft && <DraftCard detail={d} draft={reviewDraft} onEdit={startEdit} />}
              <Footer
                d={d}
                dropTargetRef={dropTarget}
                editing={editing}
                onDoneEditing={() => setEditing(null)}
                onCancelEditing={() => {
                  if (editing) writeReply(id, editing.before);
                  setEditing(null);
                  focusReply();
                }}
              />
            </>
          )}
        </div>
      </div>
      {dragging && (
        <div aria-hidden className="pointer-events-none absolute inset-2 z-10 flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-(--semantic-color-dashboard-blue-solid) bg-(--semantic-color-dashboard-blue-tint)/95 text-sm font-medium animate-in fade-in">
          <ImagePlusIcon className="size-6 text-(--semantic-color-dashboard-blue-text)" />
          松开添加到附件
        </div>
      )}
      <AlertDialog open={replacing !== null} onOpenChange={(o) => !o && setReplacing(null)}>
        <AlertDialogContent
          onCloseAutoFocus={(e) => {
            // 确认后焦点交给输入框；取消时回到触发按钮（Radix 默认）
            if (editing) {
              e.preventDefault();
              focusReply();
            }
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>替换当前输入？</AlertDialogTitle>
            <AlertDialogDescription>输入框里有还没发出的内容。改后发送会把 AI 草稿放进输入框；点「不改了」可以换回现在的内容。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <Button
              onClick={() => {
                if (replacing) beginEdit(replacing);
                setReplacing(null);
              }}
            >
              替换
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

/** 会话看不到了（404）：并发认领输给同事（员工看不到同事处理中的会话），或已删除、不在可见范围 */
function Gone({ id, lostTo, wasMine }: { id: string; lostTo?: string; wasMine: boolean }) {
  const { hrefFor } = useWbParams();
  return (
    <div className="flex w-full max-w-sm flex-col items-center">
      <EmptyState
        bare
        icon={<MessageSquareOffIcon />}
        title={lostTo ? `${lostTo} 已认领这个会话` : wasMine ? "这个会话已不在你名下" : "找不到或已删除"}
        text={
          lostTo
            ? "同事处理中的会话要有「看全部并改派」权限才能查看，回到列表接待其他买家。"
            : wasMine
              ? "它被改派给了同事，或管理员调整了你负责的店铺。同事处理中的会话要有「看全部并改派」权限才能查看。"
              : "会话可能已被删除，或不在你负责的店铺与可见范围内。"
        }
        action={
          <Button asChild variant="outline" size="sm">
            <Link href={hrefFor()}>回到会话列表</Link>
          </Button>
        }
      />
      <UnsentReply id={id} className="mt-6 w-full bg-card text-left shadow-field" />
    </div>
  );
}

/** 输入框已经不在（会话被他人接手、已结束、看不到了）时，把没发出的回复留给本人复制。底色由所在位置给：画布上是白卡，白色横带里是浅灰底 */
function UnsentReply({ id, className }: { id: string; className?: string }) {
  const [text, setText] = useReplyText(id);
  if (!text.trim()) return null;
  return (
    <div className={cn("rounded-xl px-3 py-2.5", className)}>
      <p className="text-xs font-medium text-muted-foreground">你未发出的回复</p>
      <p className="mt-1 line-clamp-4 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</p>
      <div className="mt-2 flex gap-2">
        <Button
          size="xs"
          variant="outline"
          onClick={() =>
            navigator.clipboard
              .writeText(text)
              .then(() => toast.success("已复制"))
              .catch(() => toast.error("复制没有成功，请手动选中文字复制"))
          }
        >
          <CopyIcon />
          复制
        </Button>
        <Button size="xs" variant="ghost" onClick={() => setText("")}>
          不要了
        </Button>
      </div>
    </div>
  );
}

/** 「已认领」提示的停留时长，与全局通知的默认时长一致 */
const CLAIMED_NOTE_MS = 4000;

function Header({ d, tz, canSendDraft, learning, onLearn, searching, onSearch, moreRef }: { d: ConversationDetail; tz: string; canSendDraft: boolean; learning: boolean; onLearn: () => void; searching: boolean; onSearch: () => void; moreRef: React.Ref<HTMLButtonElement> }) {
  const c = d.conversation;
  const buyerHintId = useId();
  const { set, hrefFor } = useWbParams();
  const listHref = hrefFor();
  const qc = useQueryClient();
  const me = useMe();
  // 刚认领成功的会话 id：提示只显示在这个会话的会话头下沿
  const [claimedId, setClaimedId] = useState<string | null>(null);
  useEffect(() => {
    if (!claimedId) return;
    const timer = setTimeout(() => setClaimedId(null), CLAIMED_NOTE_MS);
    return () => clearTimeout(timer);
  }, [claimedId]);
  const claim = useMutation({
    mutationFn: () => api.post(`/api/v1/conversations/${c.id}/claim`, { version: c.version }),
    onSuccess: () => {
      setClaimedId(c.id);
      // 认领按钮随即消失，焦点交给输入框，接着就能回复
      focusReply();
    },
    onError: (e) => {
      rememberClaimLost(qc, c.id, e);
      toast.error("没有认领成功", { description: errorText(e) });
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["conversation", c.id] });
      qc.invalidateQueries({ queryKey: ["conversations"] });
      qc.invalidateQueries({ queryKey: ["nav-summary"] });
    },
  });
  const mine = c.claimedBy?.id === me.data?.active.membershipId;
  // 状态签的颜色与列表行一致：蓝 = 我处理中，青 = AI，琥珀 = 待认领，其余中性
  let stateTone: Tone = "neutral";
  let stateText: React.ReactNode = "已结束";
  if (c.handlingState === "human") {
    if (!c.claimedBy) stateText = "平台后台已有人回复";
    else if (mine) {
      stateTone = "blue";
      stateText = "我处理中";
    } else
      stateText = (
        <>
          <span className="truncate">{c.claimedBy.name}</span>
          <span className="shrink-0">处理中</span>
        </>
      );
  } else if (c.handlingState === "bot") {
    stateTone = "cyan";
    stateText = d.draft ? "AI 草稿待审" : "AI 接待中";
  } else if (c.handlingState === "awaiting_human") {
    stateTone = "amber";
    stateText = <span className="truncate">{`待认领${c.handoffReason ? ` · ${HANDOFF_LABEL[c.handoffReason] ?? c.handoffReason}` : ""}`}</span>;
  }

  const endLabel = c.shop.readOnly ? "结束会话（只读接入，只在 Shopilot 内结束）" : c.shop.platform === "tiktok" ? "结束会话（同步结束 TikTok 会话）" : "结束会话（Shopee 没有结束会话接口，只在 Shopilot 内结束）";
  const transferLabel = c.claimedBy && !mine ? "改派给其他同事" : "转交给同事";

  return (
    // relative z-1：下沿的认领提示以会话头为定位基准，并随会话头盖在后面的搜索条和时间线之上；拖拽遮罩是 z-10，仍在最上
    <div className="@container/head relative z-1 shrink-0">
      {/* 身份信息和操作并排，按会话头自身的宽度分三档（占位 ConversationPlaceholder 用同一组阈值）：
          34rem 起放头像、间距宽松；28rem 到 34rem 收起头像、收紧间距，图标仍直接可点（双栏 768 到 847、三栏 1075 到 1211 的视口落在这一档）；
          窄于 28rem 只留认领，其余操作收进「更多操作」菜单。
          手机单栏（md 以下）整行图标要到 36rem 才放：五个图标加认领之外还留得下约 12rem 的买家名与店铺名，再窄就用「更多操作」；
          头像不放（列表里刚看过），「买家与订单」由买家名按钮打开，不另放图标（TC-CONV-108）。
          名称放不下时截断；连 8rem（宽档 12rem）都留不出时操作才整排换到下一行（RESP-036） */}
      {/* 这一条和左栏标题、右栏页签同高（md 起最少 52px），三栏的底线在同一条横线上 */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b bg-card px-2 py-1.5 md:min-h-13 md:px-4 @max-[34rem]/head:gap-x-1">
        <div className="flex min-w-0 flex-[1_1_12rem] items-center gap-3 max-md:gap-1 @max-[34rem]/head:basis-32 @max-[34rem]/head:gap-1">
          <Button asChild variant="ghost" size="icon-sm" className="-ml-1 size-11 md:hidden">
            <Link href={listHref} aria-label="返回会话列表">
              <ChevronLeftIcon />
            </Link>
          </Button>
          <PersonAvatar name={c.buyerName} src={c.buyerAvatarUrl} className="size-9 max-md:hidden @max-[34rem]/head:hidden" />
          <div className="min-w-0 flex-1">
            {/* 名称由买家名、平台站点、店铺名读出，与屏幕上的字一致；点开后的去向放在描述里 */}
            <button
              type="button"
              aria-describedby={buyerHintId}
              aria-haspopup="dialog"
              data-tour="wb-buyer-toggle"
              onClick={() => set({ panel: "buyer" }, "push")}
              className="state-layer focus-ring flex min-h-11 w-full flex-col items-start justify-center rounded-sm text-left @min-[60rem]/wb:hidden"
            >
              <span className="flex w-full items-center gap-1">
                <span className="min-w-0 truncate leading-5 font-semibold">{c.buyerName}</span>
                <ChevronRightIcon className="size-4 shrink-0 text-foreground/60" aria-hidden="true" />
              </span>
              <span className="flex w-full items-center gap-1.5 text-xs leading-5 text-muted-foreground">
                <PlatformTag platform={c.shop.platform} market={c.shop.market} className="border-0 px-0" />
                <span className="min-w-0 truncate" title={c.shop.name}>{c.shop.name}</span>
              </span>
            </button>
            <span id={buyerHintId} hidden>查看买家与订单</span>
            <p className="hidden min-w-0 items-center gap-2 @min-[60rem]/wb:flex">
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="min-w-0 truncate leading-5 font-semibold">{c.buyerName}</span>
                </TooltipTrigger>
                <TooltipContent>{c.buyerName}</TooltipContent>
              </Tooltip>
              {/* 平台签用浅底、不描边，和下面状态行的签是同一种做法 */}
              <PlatformTag platform={c.shop.platform} market={c.shop.market} className="border-0 bg-muted" />
            </p>
            <p className="hidden truncate text-xs leading-4 text-muted-foreground @min-[60rem]/wb:block" title={c.shop.name}>{c.shop.name}</p>
          </div>
        </div>
        <div className="ml-auto flex items-center gap-1 @max-[34rem]/head:gap-0.5">
          {/* 触屏宽度（md 以下）图标按钮与「认领」同为 44px，按钮之间不再另留缝，买家名和这组按钮仍在同一行；紧凑档同样不留缝，按钮尺寸不变 */}
          {/* 这排图标与下面的「更多操作」任何宽度都只显示其一：md 起以 28rem 为界，md 以下以 36rem 为界，两边的条件互补 */}
          <div className="flex items-center gap-1 max-md:gap-0 @max-[34rem]/head:gap-0 @max-md/head:hidden max-md:@max-[36rem]/head:hidden">
            {d.permissions.canUnclaim && (
              <IconAction label="取消认领（放回待认领）" onClick={() => set({ dialog: "unclaim" }, "push")}>
                <UserMinusIcon />
              </IconAction>
            )}
            {d.permissions.canTransfer && (
              <IconAction label={transferLabel} tour="wb-transfer" onClick={() => set({ dialog: "transfer" }, "push")}>
                <UserPlusIcon />
              </IconAction>
            )}
            {d.permissions.canClose && (
              <IconAction label={endLabel} onClick={() => set({ dialog: "end" }, "push")}>
                <CircleCheckIcon />
              </IconAction>
            )}
            <IconAction label="建工单" onClick={() => set({ dialog: "ticket" }, "push")}>
              <ClipboardListIcon />
            </IconAction>
            <IconAction id="wb-search-toggle" label="在会话中搜索" pressed={searching} onClick={onSearch}>
              <SearchIcon />
            </IconAction>
            <IconAction label="提交学习" tour="wb-learn" pressed={learning} onClick={onLearn}>
              <GraduationCapIcon />
            </IconAction>
          </div>
          <DropdownMenu modal={false}>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <Button ref={moreRef} variant="ghost" size="icon-sm" aria-label="更多操作" data-tour={d.permissions.canTransfer ? "wb-learn wb-transfer" : "wb-learn"} className="text-foreground/70 max-md:size-11 md:@md/head:hidden max-md:@min-[36rem]/head:hidden">
                    <EllipsisIcon />
                  </Button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent>更多操作</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end" className="min-w-48">
              {d.permissions.canUnclaim && (
                <DropdownMenuItem onSelect={() => set({ dialog: "unclaim" }, "push")}>
                  <UserMinusIcon />
                  取消认领
                </DropdownMenuItem>
              )}
              {d.permissions.canTransfer && (
                <DropdownMenuItem onSelect={() => set({ dialog: "transfer" }, "push")}>
                  <UserPlusIcon />
                  {transferLabel}
                </DropdownMenuItem>
              )}
              {d.permissions.canClose && (
                <DropdownMenuItem aria-label={endLabel} onSelect={() => set({ dialog: "end" }, "push")}>
                  <CircleCheckIcon />
                  结束会话
                </DropdownMenuItem>
              )}
              {(d.permissions.canUnclaim || d.permissions.canTransfer || d.permissions.canClose) && <DropdownMenuSeparator />}
              <DropdownMenuItem onSelect={() => set({ dialog: "ticket" }, "push")}>
                <ClipboardListIcon />
                建工单
              </DropdownMenuItem>
              <DropdownMenuCheckboxItem checked={searching} onCheckedChange={onSearch}>
                在会话中搜索
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem checked={learning} onCheckedChange={onLearn}>
                提交学习
              </DropdownMenuCheckboxItem>
              <DropdownMenuItem className="@min-[60rem]/wb:hidden" onSelect={() => set({ panel: "buyer" }, "push")}>
                <PanelRightIcon />
                买家与订单
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {/* 右栏并排时（工作台宽度够放三栏，见 BuyerColumn）不需要抽屉入口 */}
          <IconAction label="买家与订单" className="max-md:hidden @max-md/head:hidden @min-[60rem]/wb:hidden" onClick={() => set({ panel: "buyer" }, "push")}>
            <PanelRightIcon />
          </IconAction>
          {/* 草稿可直接发送时，实心按钮留给「认领并发送」。 */}
          {d.permissions.canClaim && (
            <>
              <span aria-hidden className="mx-1 h-5 w-px bg-border @max-[34rem]/head:hidden max-md:@max-[36rem]/head:hidden" />
              <Button size="sm" variant={canSendDraft ? "outline" : "default"} data-tour="wb-claim" disabled={claim.isPending} onClick={() => claim.mutate()} className="px-3.5 max-md:h-11 max-md:px-2.5">
                {claim.isPending ? <LoaderCircleIcon className="animate-spin" /> : <HandIcon />}
                认领
              </Button>
            </>
          )}
        </div>
      </div>
      {/* 状态行每个会话都有：处理状态在前，买家在等时接等待时长与接待时限，没在等时写买家最后发言的时间。切会话时会话头的高度不变。
          它排在头部那条线的下面、压在时间线的画布上，自己不画线；消息滚上来时在它的下沿渐隐 */}
      <div className="relative flex min-h-9 flex-wrap items-center gap-x-2.5 gap-y-1 bg-background px-4 py-2 text-xs text-muted-foreground after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-3 after:bg-linear-to-b after:from-background after:to-transparent">
        <Tag tone={stateTone}>{stateText}</Tag>
        {c.buyerKind === "affiliate" && <Tag>达人会话</Tag>}
        {c.waitingSinceSec !== null && (
          <WaitNote sec={c.waitingSinceSec} overdue={c.overdue} late={c.waitingSinceSec >= c.responseSlaMinutes * 30} />
        )}
        {c.waitingSinceSec !== null && <span className="whitespace-nowrap tabular-nums">接待时限 {c.responseSlaMinutes} 分钟</span>}
        {c.waitingSinceSec === null && c.lastBuyerAt && <span className="whitespace-nowrap tabular-nums">买家最后发言 {inTz(c.lastBuyerAt, tz, "MM-dd HH:mm")}</span>}
        {c.shop.status !== "connected" && (
          <span className="inline-flex items-center gap-1 font-medium text-destructive">
            <TriangleAlertIcon className="size-3.5 shrink-0" aria-hidden="true" />
            {c.shop.status === "disconnected" ? "店铺已断开，暂时不能发送" : "店铺授权已失效，暂时不能发送"}
          </span>
        )}
      </div>
      {/* 认领成功的提示：悬在会话头下沿，不占高度、不接点击，买家名和「更多操作」菜单不被挡住。容器常驻，文字填进来时读屏才会播报 */}
      <div role="status" className="pointer-events-none absolute inset-x-0 top-full flex justify-center pt-2">
        {claimedId === c.id && (
          <span className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-popover ps-2.5 pe-3.5 text-sm font-medium text-popover-foreground shadow-float duration-(--semantic-motion-duration-fast) motion-safe:animate-in motion-safe:fade-in">
            <CircleCheckIcon className="size-4 shrink-0 text-(--semantic-color-feedback-success)" aria-hidden="true" />
            已认领
          </span>
        )}
      </div>
    </div>
  );
}

function IconAction({ id, label, tour, onClick, children, className, pressed }: { id?: string; label: string; tour?: string; onClick: () => void; children: React.ReactNode; className?: string; pressed?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button id={id} variant="ghost" size="icon-sm" aria-label={label} aria-pressed={pressed} data-tour={tour} onClick={onClick} className={cn("text-foreground/70 max-md:size-11", pressed && "bg-(--semantic-color-dashboard-blue-soft) text-(--semantic-color-dashboard-blue-text)", className)}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function Footer({ d, dropTargetRef, editing, onDoneEditing, onCancelEditing }: { d: ConversationDetail; dropTargetRef: React.RefObject<((files: File[]) => void) | null>; editing: EditingDraft; onDoneEditing: () => void; onCancelEditing: () => void }) {
  const c = d.conversation;
  let reason: string | null = null;
  if (c.handlingState === "closed") reason = "会话已结束。买家再发消息时会开新的会话段，按当时的接待模式进入 AI 或待认领。";
  else if (c.shop.status === "disconnected") reason = "店铺已断开，管理员在「店铺与连接」重新授权后恢复发送。";
  else if (!d.permissions.canSend || !c.canReply)
    reason =
      c.replyBlockedReason ??
      (c.handlingState === "human"
        ? c.claimedBy
          ? `${c.claimedBy.name} 正在处理，只有处理人能发送。`
          : d.permissions.canClaim
            ? "平台后台有人回复过这个会话。点上方「认领」接手，之后在这里继续回复。"
            : "平台后台有人回复过这个会话。"
        : "当前角色不能在这个会话里发送。");
  if (reason) {
    return (
      <div className="shrink-0 border-t border-border bg-card py-3">
        <div className={PANE_MEASURE}>
          <p className="flex items-start gap-2 text-sm leading-6 text-muted-foreground">
            <InfoIcon className="mt-1 size-4 shrink-0 text-(--semantic-color-text-secondary)" aria-hidden="true" />
            <span className="min-w-0">{reason}</span>
          </p>
          <UnsentReply id={c.id} className="mt-2 bg-muted" />
        </div>
      </div>
    );
  }
  return <Composer detail={d} dropTargetRef={dropTargetRef} editing={editing} onDoneEditing={onDoneEditing} onCancelEditing={onCancelEditing} />;
}
