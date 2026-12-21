"use client";

import { infiniteQueryOptions, type QueryClient, queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRingIcon, Building2Icon, DatabaseIcon, type LucideIcon, ReceiptTextIcon, ScrollTextIcon, ShieldCheckIcon, TriangleAlertIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { Me } from "@/contracts/auth";
import type { FeishuView } from "@/contracts/feishu";
import type { AuditList, DataPolicyView, InvoiceProfilesResponse, MerchantView, NotificationRules, SecurityPolicyView } from "@/contracts/settings";
import type { MembersResponse } from "@/contracts/team";
import { Facts } from "@/components/common/facts";
import { HintIcon, PageHeader, PageScroll } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card-clean";
import { useMarkerSlide, useMergedRef } from "@/components/ui/marker-slide";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { api, errorText } from "@/lib/api";
import { constrainedNetwork } from "@/lib/constrained-network";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * 设置数据读到后这段时间内算新：页面挂载、切回标签页都直接用缓存，不再请求；超过后在下一次挂载或切回时后台核对一次。
 * 保存后的失效、其他标签页的保存通知、导出进度轮询不受它限制
 */
const FRESH_MS = 15_000;

/**
 * 一条首屏读取：query 给页面用；warm 按低优先级把同一个 key 预读进同一个 QueryClient。
 * 预读只补缓存里还没有的数据；读过的不重读，够不够新留给页面挂载时按 FRESH_MS 判断，保存后标为过期的也在那时重读。
 * 预读只发一次、失败不重试，失败过的留给页面自己读；perm 是接口要的权限，当前成员没有就不预读
 */
function read<T>(queryKey: string[], url: string, perm = "settings.manage") {
  return {
    query: queryOptions({ queryKey, queryFn: () => api.get<T>(url), staleTime: FRESH_MS }),
    warm: (qc: QueryClient, perms: string[]) => {
      if (perms.includes(perm) && unread(qc, queryKey)) void qc.prefetchQuery({ queryKey, queryFn: () => api.get<T>(url, { priority: "low" }), retry: false });
    },
  };
}

/** 缓存里没有这份数据，预读也没失败过 */
function unread(qc: QueryClient, queryKey: readonly unknown[]) {
  const state = qc.getQueryState(queryKey);
  return state?.data === undefined && state?.status !== "error";
}

/** 各设置页首屏的读取，都是同源、无副作用的 GET，除成员列表要 team.manage 外都要 settings.manage；飞书群列表要调飞书、导出与下载有副作用，不在这里 */
export const settingsReads = {
  merchant: read<MerchantView>(["merchant"], "/api/v1/merchant"),
  recentChanges: read<AuditList>(["audit-logs", "settings-recent"], "/api/v1/audit-logs?module=settings&range=90d&limit=5"),
  members: read<MembersResponse>(["members", "week", "all", "all"], "/api/v1/members?period=week&role=all&status=all", "team.manage"),
  invoiceProfile: read<InvoiceProfilesResponse>(["invoice-profile"], "/api/v1/invoice-profile"),
  notificationRules: read<NotificationRules>(["notification-rules"], "/api/v1/notification-rules"),
  feishu: read<FeishuView>(["feishu"], "/api/v1/feishu"),
  securityPolicy: read<SecurityPolicyView>(["security-policy"], "/api/v1/security-policy"),
  dataPolicy: read<DataPolicyView>(["data-policy"], "/api/v1/data-policy"),
};

/** 审计日志列表，qs 是筛选条件（range、module、actor）；low 是预读 */
export function auditLogsQuery(qs: string, low = false) {
  return infiniteQueryOptions({
    queryKey: ["audit-logs", qs],
    queryFn: ({ pageParam }) => {
      const url = `/api/v1/audit-logs?${qs}&limit=50${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""}`;
      return low ? api.get<AuditList>(url, { priority: "low" }) : api.get<AuditList>(url);
    },
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    staleTime: FRESH_MS,
  });
}

/** 审计日志页默认筛选（近 30 天、全部模块、全部操作人）的第一页 */
function warmDefaultAuditLogs(qc: QueryClient) {
  const options = auditLogsQuery("range=30d", true);
  if (unread(qc, options.queryKey)) void qc.prefetchInfiniteQuery({ ...options, retry: false });
}

/** 设置各页读取的 queryKey 首段，用来圈出「设置数据」 */
const SETTINGS_KEYS = new Set<unknown>(Object.values(settingsReads).map((r) => r.query.queryKey[0]));
const isSettingsQuery = (q: { queryKey: readonly unknown[] }) => SETTINGS_KEYS.has(q.queryKey[0]);

const NAV = [
  { href: "/settings", label: "商户资料", icon: Building2Icon, warm: [settingsReads.merchant.warm, settingsReads.recentChanges.warm, settingsReads.members.warm] },
  { href: "/settings/invoice", label: "开票资料", icon: ReceiptTextIcon, warm: [settingsReads.invoiceProfile.warm] },
  { href: "/settings/notify", label: "通知", icon: BellRingIcon, warm: [settingsReads.notificationRules.warm, settingsReads.feishu.warm] },
  { href: "/settings/security", label: "安全与登录", icon: ShieldCheckIcon, warm: [settingsReads.securityPolicy.warm, settingsReads.members.warm] },
  { href: "/settings/data", label: "数据与隐私", icon: DatabaseIcon, warm: [settingsReads.dataPolicy.warm] },
  { href: "/settings/audit", label: "审计日志", icon: ScrollTextIcon, warm: [settingsReads.members.warm, warmDefaultAuditLogs] },
];

/**
 * 进入设置后，把其余分组里还没读过的首屏数据一组一组预读好（同一分组内并行），读过的分组不发请求。
 * 标签页在后台，或当前还有读写在途（本页首屏、保存、导出进度轮询）时让路：不定时轮询，等缓存里有读写结束或标签页切回前台再接着读。
 * 全部读过后撤掉监听，闲置时没有定时器
 */
function useWarmSettings(pathname: string, enabled: boolean, perms: string[]) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    const rest = NAV.filter((n) => n.href !== pathname);
    let timer: ReturnType<typeof setTimeout> | undefined;
    function stop() {
      clearTimeout(timer);
      offQueries();
      offMutations();
      document.removeEventListener("visibilitychange", wake);
    }
    function pump() {
      timer = undefined;
      while (document.visibilityState === "visible" && qc.isFetching() === 0 && qc.isMutating() === 0) {
        const next = rest.shift();
        if (!next) {
          stop();
          return;
        }
        for (const warm of next.warm) warm(qc, perms);
      }
    }
    function wake() {
      if (timer === undefined && document.visibilityState === "visible") timer = setTimeout(pump, 300);
    }
    const offQueries = qc.getQueryCache().subscribe(wake);
    const offMutations = qc.getMutationCache().subscribe(wake);
    document.addEventListener("visibilitychange", wake);
    wake();
    return stop;
  }, [qc, pathname, enabled, perms]);
}

/**
 * 保存与预读、与其他标签页之间的次序：
 * 保存一开始就撤掉还在途、没有页面在用的设置预读——它们带回的是保存之前的数据，晚到会盖掉保存后的失效标记；
 * 保存成功后通知本浏览器里同一成员身份的其他标签页把设置数据标为过期：在前台的立刻重读正在显示的，在后台的等切回来再读。
 * 频道按成员身份分开，开着别的商户的标签页收不到；通知不带内容
 */
function useSettingsWrites(membershipId: string) {
  const qc = useQueryClient();
  useEffect(() => {
    let channel: BroadcastChannel | undefined;
    try {
      channel = new BroadcastChannel(`shopilot-settings-writes:${membershipId}`);
      channel.onmessage = () => void qc.invalidateQueries({ predicate: isSettingsQuery, refetchType: document.visibilityState === "visible" ? "active" : "none" });
    } catch {
      // 浏览器不支持或隐私环境不让建频道：只少了跨标签页通知，本页的保存与预读照常
    }
    const off = qc.getMutationCache().subscribe((e) => {
      if (e.type !== "updated") return;
      if (e.action.type === "pending") void qc.cancelQueries({ type: "inactive", fetchStatus: "fetching", predicate: isSettingsQuery });
      if (e.action.type === "success") channel?.postMessage(null);
    });
    return () => {
      off();
      channel?.close();
    };
  }, [qc, membershipId]);
}

export function useMerchant() {
  return useQuery(settingsReads.merchant.query);
}

/**
 * 页内筛选写进 URL（INT-020）；等于默认值时从 URL 去掉。
 * 这些参数只有本页的客户端代码读，用原生 history 改地址栏：useSearchParams 立即跟着变，不向服务器重新要页面
 */
export function useQueryParam(name: string, fallback: string) {
  const params = useSearchParams();
  const value = params.get(name) ?? fallback;
  const set = (v: string) => {
    const next = new URLSearchParams(window.location.search);
    if (v === fallback) next.delete(name);
    else next.set(name, v);
    const qs = next.toString();
    window.history.replaceState(null, "", qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
  };
  return [value, set] as const;
}

/** 待删除横幅（PAGE-SETTINGS 页态）：显示清除日期，所有者可撤销 */
function DeletionBanner({ me }: { me: Me }) {
  const merchant = useMerchant();
  const qc = useQueryClient();
  const cancel = useMutation({
    mutationFn: () => api.post("/api/v1/merchant/deletion/cancel"),
    onSuccess: () => {
      toast.success("已撤销删除。成员保持停用，需要时在团队与权限逐个重新启用；店铺需要重新授权。");
      qc.invalidateQueries({ queryKey: ["merchant"] });
      qc.invalidateQueries({ queryKey: ["me"] });
      qc.invalidateQueries({ queryKey: ["audit-logs"] });
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const deletion = merchant.data?.deletion;
  if (!deletion) return null;
  return (
    <div role="status" className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-(--semantic-radius-lg) bg-(--semantic-color-feedback-warning-soft) px-4 py-3.5 md:px-5">
      <div className="flex min-w-0 flex-1 basis-72 items-start gap-3">
        <TriangleAlertIcon className="mt-0.5 size-5 shrink-0 text-(--semantic-color-feedback-warning)" aria-hidden />
        <div className="min-w-0">
          <p className="font-medium text-pretty">商户待删除，{inTz(deletion.purgeAt, me.active.timezone, "yyyy-MM-dd HH:mm")} 清除全部业务数据</p>
          <p className="mt-0.5 text-sm text-pretty text-foreground/80">店铺已断开，除所有者外的成员已停用。清除前所有者可以撤销；撤销后成员保持停用，店铺需要重新授权。</p>
        </div>
      </div>
      {me.active.isOwner && (
        <Button variant="outline" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
          {cancel.isPending && <Spinner />}
          撤销删除
        </Button>
      )}
    </div>
  );
}

// 官方 CardClean 自带的样式不分层，Tailwind 工具类盖不过它，适配只经它公开的变量：内边距 20px，md 以下由 --settings-card-pad 收到 16px
const CARD_VARS = { "--ui-crdc-pad": "var(--settings-card-pad, 1.25rem)" } as React.CSSProperties;

/**
 * 设置卡片（官方 CardClean）：标题、说明在上，正文用 CardContent、页脚用 CardFooter 作为子元素传入。
 * 卡片根上的字号是 13px，正文的 CardContent 写 text-sm 回到全站正文字号。
 * 标题左边的图标底块取当前模块的浅色；side 给辅助栏里的小卡片，图标不带底块、标题小一号。
 * action 留在标题行末尾，只放开关、徽标、小按钮；wideAction 给带文字的宽按钮，放得下时在标题右侧，放不下时换到说明下方靠右
 */
export function SettingsCard({
  icon: Icon,
  side,
  title,
  description,
  hint,
  action,
  wideAction,
  children,
}: {
  /** 只在 side 小卡里显示；正文卡的标题、说明和内容同一条左边线，标题前不放图标 */
  icon?: LucideIcon;
  side?: boolean;
  title?: string;
  description?: React.ReactNode;
  /** 低频说明：标题旁的「i」，悬停或键盘聚焦时出现 */
  hint?: React.ReactNode;
  action?: React.ReactNode;
  wideAction?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const header = title && (
    <CardHeader
      titleAs="h2"
      className={cn(wideAction && "min-w-0 flex-1 basis-64")}
      icon={Icon && side && <Icon aria-hidden />}
      title={
        <span className={cn("flex items-center gap-1.5 leading-5 font-semibold text-balance", side ? "text-sm" : "text-base")}>
          {title}
          {hint && <HintIcon label={`${title}说明`}>{hint}</HintIcon>}
        </span>
      }
      description={description}
      action={action}
    />
  );
  return (
    <Card as="section" style={CARD_VARS} className="max-md:[--settings-card-pad:1rem]">
      {wideAction ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          {header}
          <div className="ms-auto flex flex-wrap items-center justify-end gap-2">{wideAction}</div>
        </div>
      ) : (
        header
      )}
      {children}
    </Card>
  );
}

/** 设置行：左边是名称与说明，右边是控件或当前取值。放不下时控件整体换到说明下方，不挤压文字；右边是一段文字时最宽占满一行、在行内折行 */
export function SettingRow({ title, desc, htmlFor, children }: { title: string; desc?: React.ReactNode; htmlFor?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3.5">
      <div className="min-w-0 flex-1 basis-44">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="block text-sm font-medium">
            {title}
          </label>
        ) : (
          <p className="text-sm font-medium">{title}</p>
        )}
        {desc && <p className="mt-0.5 text-xs leading-relaxed text-pretty text-muted-foreground">{desc}</p>}
      </div>
      <div className="max-w-full shrink-0 text-sm empty:hidden">{children}</div>
    </div>
  );
}

/** 横向分组条哪一侧还有没露出的分组，就在哪一侧渐隐（RESP-016）；取值写进 .group-strip 的 data-fade */
function useStripFade(ref: React.RefObject<HTMLElement | null>) {
  const [fade, setFade] = useState<"start" | "end" | "both">();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const start = el.scrollLeft > 1;
      const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setFade(start && end ? "both" : start ? "start" : end ? "end" : undefined);
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, [ref]);
  return fade;
}

// 用键盘（回车）打开另一个分组到那个分组的骨架就位之间：各分组页各挂各的骨架，旧导航连同焦点一起卸载，焦点会掉到 body。
// 先记下是哪个成员身份、要去哪个分组，目标分组的骨架挂载时把焦点接到当前项，再按 Tab 就到下一个分组（TC-SET-019）。
// 只用一次，超过 KEYBOARD_OPEN_MS 作废；鼠标点按不记，期间焦点移到别的控件就取消
const KEYBOARD_OPEN_MS = 10_000;
let keyboardOpen: { membershipId: string; href: string; at: number } | undefined;

/**
 * 商户设置的公共骨架：标题、待删除横幅、分组导航（宽屏左侧 200px 列，窄屏顶部横向条）。
 * 六个分组的页头、导航和内容共用同一个居中的限宽区域：换分组时导航和内容的左右缘不动，页头里的保存按钮右缘就是内容最右缘（TC-SET-020）。
 * 导航右边默认是一栏正文，占满余下的宽度；aside 是辅助栏，xl 起排在正文右侧（20rem，正文列最宽 48rem），窄一些时排到正文下方
 */
export function SettingsFrame({ me, facts, aside, children }: { me: Me; facts?: React.ReactNode; aside?: React.ReactNode; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const qc = useQueryClient();
  // 省流量模式或 2G：不主动预读，只在用户指向某个分组时读那一个
  const [constrained] = useState(constrainedNetwork);
  // 用户指向（悬停、触摸、键盘聚焦）的分组：立刻预读它的页面和还没读过的首屏数据，两边同时发
  const [intent, setIntent] = useState<string>();
  const perms = me.active.permissions;
  useWarmSettings(pathname, !constrained, perms);
  useSettingsWrites(me.active.membershipId);
  const listRef = useRef<HTMLUListElement>(null);
  const fade = useStripFade(listRef);
  // 每个分组页各自渲染这份导航，换分组时导航重新挂载：选中底色从上一页导航的位置滑过来
  const slide = useMarkerSlide<HTMLUListElement>('a[aria-current="page"]', "settings-nav");
  // 窄屏横向条放不下全部分组时，把当前分组滚进可见区域。条的宽度变了（窗口缩放、转屏，从宽屏竖排变回横向条）再对一次；
  // 用户自己滑动时条的宽度不变，不会被拉回（TC-SET-020）
  useEffect(() => {
    const ul = listRef.current;
    if (!ul) return;
    let width = -1;
    const reveal = () => {
      if (ul.clientWidth === width) return;
      width = ul.clientWidth;
      const current = ul.querySelector<HTMLElement>('[aria-current="page"]');
      if (!current || ul.scrollWidth <= ul.clientWidth) return;
      ul.scrollLeft = Math.max(0, current.offsetLeft - ul.offsetLeft - 16);
    };
    reveal();
    const ro = new ResizeObserver(reveal);
    ro.observe(ul);
    return () => ro.disconnect();
  }, [pathname]);
  const membershipId = me.active.membershipId;
  // 键盘打开本分组后接到焦点的导航项
  const refocused = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const open = keyboardOpen;
    if (!open || open.href !== pathname || open.membershipId !== membershipId) return;
    keyboardOpen = undefined;
    const current = listRef.current?.querySelector<HTMLElement>('[aria-current="page"]');
    const focused = document.activeElement;
    // 已过期，或焦点已经在别的控件上：不接
    if (!current || performance.now() - open.at > KEYBOARD_OPEN_MS || (focused && focused !== document.body && focused !== current)) return;
    current.focus();
    refocused.current = current;
  }, [pathname, membershipId]);
  // 有的分组页加载中和加载完各挂一个骨架：换骨架前焦点还在接到的导航项上，就交给同一分组的下一个骨架
  useLayoutEffect(
    () => () => {
      if (refocused.current && document.activeElement === refocused.current) keyboardOpen = { membershipId, href: pathname, at: performance.now() };
    },
    [pathname, membershipId],
  );
  const currentNav = NAV.find((item) => item.href === pathname);
  return (
    <PageScroll>
      {/* 六个分组的页头、横幅和网格共用一个居中的限宽区域，宽度上限等于下面三栏网格各列加列距的合计，改列宽时这个上限一起改；路由加载态（loading.tsx）渲染的也是本组件，宽度跟着这里走。限宽放在这一层，PageScroll 是滚动容器，收窄它滚动条会离开页面右边 */}
      <div className="mx-auto xl:max-w-[calc(200px+1.5rem+48rem+1.5rem+20rem)]">
        {/* 各分组传来的事实按「 · 」分项，排成间距分隔、整项换行的一行 */}
        <PageHeader title="商户设置" facts={typeof facts === "string" ? <Facts items={facts.split(" · ")} /> : (facts ?? " ")} />
        <DeletionBanner me={me} />
        {/* 内容列最宽 48rem，有没有右边栏都一样：表单和开关行不被拉到上千像素宽，换分组时内容的左右缘也不动 */}
        <div className={cn("grid grid-cols-1 items-start gap-4 lg:grid-cols-[200px_minmax(0,48rem)] lg:gap-x-6", aside ? "xl:grid-cols-[200px_minmax(0,48rem)_minmax(0,20rem)]" : undefined)}>
          <nav aria-label="商户设置分组" className="min-w-0 lg:sticky lg:top-0">
            {/* 窄屏：六个分组收进一个下拉，上面已经有一条模块分组条，这里不再叠第二条横滑的导航 */}
            <Select value={pathname} onValueChange={(href) => router.push(href)}>
              <SelectTrigger aria-label="切换设置分组" className="h-11 w-full font-medium lg:hidden">
                <SelectValue>
                  <span className="flex items-center gap-2">
                    {currentNav && <currentNav.icon aria-hidden className="text-(--semantic-color-text-secondary)" />}
                    {currentNav?.label}
                  </span>
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {NAV.map((item) => (
                  <SelectItem key={item.href} value={item.href}>
                    <item.icon aria-hidden className="text-(--semantic-color-text-secondary)" />
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <ul ref={useMergedRef(listRef, slide)} data-hscroll="intended" data-fade={fade} className={cn("scroll-nav -m-1 hidden gap-1 overflow-x-auto p-1 lg:m-0 lg:flex lg:flex-col lg:overflow-x-visible lg:p-0", fade && "group-strip")}>
              {NAV.map((item) => {
                const active = pathname === item.href;
                const Icon = item.icon;
                const onIntent = active
                  ? undefined
                  : () => {
                      setIntent(item.href);
                      // 保存在途时不预读，免得读到保存之前的数据
                      if (qc.isMutating() === 0) for (const warm of item.warm) warm(qc, perms);
                    };
                return (
                  <li key={item.href} className="shrink-0">
                    <Link
                      href={item.href}
                      prefetch={!constrained || intent === item.href}
                      onPointerEnter={onIntent}
                      onFocus={onIntent}
                      onClick={(e) => {
                        // 键盘触发的点击 detail 为 0；带修饰键时浏览器另开标签页，本页不换分组
                        const byKeyboard = e.detail === 0 && !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey);
                        keyboardOpen = byKeyboard && !active ? { membershipId, href: item.href, at: performance.now() } : undefined;
                      }}
                      onBlur={(e) => {
                        if (e.relatedTarget) keyboardOpen = undefined;
                      }}
                      aria-current={active ? "page" : undefined}
                      // 当前分组：只换一层浅蓝底，文字加粗，图标上色；和接待设置的分组导航同一种写法
                      className={cn(
                        "state-layer focus-ring flex h-10 items-center gap-3 rounded-md px-3 text-sm whitespace-nowrap forced-colors:aria-[current]:outline",
                        active ? "bg-(--nav-soft) font-semibold text-foreground" : "text-muted-foreground",
                      )}
                    >
                      <Icon aria-hidden className={cn("size-4 shrink-0", active ? "text-(--nav-ink)" : "text-(--semantic-color-text-secondary)")} />
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
          <div className="flex min-w-0 flex-col gap-4">{children}</div>
          {aside && <div className="flex min-w-0 flex-col gap-4 lg:col-start-2 xl:col-start-auto">{aside}</div>}
        </div>
      </div>
    </PageScroll>
  );
}
