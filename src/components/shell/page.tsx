"use client";

import { PageActionSlot } from "./app-shell";
import { ArrowLeftIcon, CircleAlertIcon, InfoIcon, LockIcon, TriangleAlertIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, ViewTransition } from "react";
import type { Me } from "@/contracts/auth";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useMe } from "@/hooks/use-me";
import { ApiError, errorText } from "@/lib/api";
import { ROLE_LABEL, rolesWith, type Permission } from "@/lib/permissions";
import { cn } from "@/lib/utils";

/**
 * 内容区自身滚动（RESP-007：滚动根槽位恒定）；左右负边距与外壳主区的内边距（--page-pad）一致，滚动容器铺满视口宽，滚动条贴视口右边。
 * 滚动条槽位左右各留一条（both-edges），再加同样的内边距：内容区左右边距永远相等，任何卡片、表格、横条都不贴边、不出内容区；
 * 面板的投影落在内边距里，不被滚动容器裁掉（VIS-022）。
 * scrollLabel：页面可能没有任何链接、按钮等可聚焦内容时传。内容超出一屏时容器自己进 Tab 序列并带这个名字，
 * 键盘聚焦后用方向键、翻页键滚动（A11Y-018）；放得下时不占 Tab 停靠点。溢出只跟着挂载时已有的直接子元素的尺寸重算，
 * 传 scrollLabel 的页面要让直接子元素保持是同一批节点，会变的内容放在它们里面。
 */
export function PageScroll({ children, className, scrollLabel }: { children: React.ReactNode; className?: string; scrollLabel?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!scrollLabel || !el) return;
    const update = () => setOverflows(el.clientHeight < el.scrollHeight - 1);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    for (const child of el.children) ro.observe(child);
    return () => ro.disconnect();
  }, [scrollLabel]);
  // 吸顶页头（PageHeader sticky）的高度写进 --sticky-top：下面吸顶的表头停在它的下沿
  useEffect(() => {
    const el = ref.current;
    const head = el?.querySelector<HTMLElement>("[data-sticky-head]");
    if (!el || !head) return;
    const update = () => el.style.setProperty("--sticky-top", `${head.offsetHeight}px`);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(head);
    // 滚动过以后页头下沿才出渐隐：停在顶上时它不盖住下面第一块内容的上边
    const onScroll = () => head.toggleAttribute("data-stuck", el.scrollTop > 0);
    onScroll();
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", onScroll);
    };
  }, []);
  const region = !!scrollLabel && overflows;
  return (
    <div
      ref={ref}
      role={region ? "region" : undefined}
      aria-label={region ? scrollLabel : undefined}
      tabIndex={region ? 0 : undefined}
      className={cn(
        "scroll-y scroll-page -mx-(--page-pad) min-h-0 flex-1 px-(--page-pad) pb-8 md:px-[calc(var(--page-pad)-0.5rem)]",
        // 容器贴着视口右边和底栏，焦点环内缩才不被外壳裁掉
        region && "focus-ring focus-visible:-outline-offset-2",
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * 页头：标题行和按钮同高（36px），右侧操作对着标题行居中，说明另起一行；有没有说明和操作，标题的位置都不变。
 * 说明传空格时照样占一行，数据到了不把下面的内容往下推。RouteSkeleton 照这里的高度占位，改行高时两处一起改。
 * back：子页面回上一级的入口，是标题上方的一行小字，标题和下面的内容仍在同一条左边线上。
 * sticky：长列表页的页头吸在主滚动顶上，滚动后下沿出一段渐隐，滚上来的内容不被一条硬边切开；它的高度由 PageScroll 写进 --sticky-top。
 */
export function PageHeader({ title, facts, children, className, sticky, back }: { title: string; facts?: React.ReactNode; children?: React.ReactNode; className?: string; sticky?: boolean; back?: { href: string; label: string } }) {
  return (
    <div
      data-sticky-head={sticky || undefined}
      className={cn(
        "flex flex-wrap items-start justify-between gap-x-group gap-y-item pb-3 md:pb-group",
        // 底色左右各悬出 8px（before）：下面滚过去的面板，边上的投影不从页头两侧露出来；页头自己的盒子仍在内容列里
        sticky && "sticky top-0 z-10 bg-background before:pointer-events-none before:absolute before:inset-y-0 before:-inset-x-2 before:-z-10 before:bg-background after:pointer-events-none after:absolute after:-inset-x-2 after:top-full after:h-3 after:bg-linear-to-b after:from-background after:to-transparent after:opacity-0 data-stuck:after:opacity-100",
        className,
      )}
    >
      <div className="min-w-0">
        {back && (
          <Link href={back.href} className="state-layer focus-ring -ml-1.5 inline-flex h-7 items-center gap-1 rounded-md pr-2 pl-1 text-[13px] text-muted-foreground max-md:h-11">
            <ArrowLeftIcon aria-hidden className="size-3.5" />
            {back.label}
          </Link>
        )}
        <h1 className="type-page-title flex min-h-9 items-center">{title}</h1>
        {facts && <p className="min-h-4 text-xs text-balance text-muted-foreground tabular-nums md:mt-0.5 md:min-h-5 md:text-sm">{facts}</p>}
      </div>
      <div className="flex min-h-9 flex-wrap items-center gap-2 has-[>div:only-child:empty]:hidden">
        {children}
        <PageActionSlot />
      </div>
    </div>
  );
}

/**
 * 面板：affectUI Clean 卡片的表面，底色、圆角、投影直接读 --aui-surface、--aui-radius-lg、--aui-shadow-card，
 * 边线是投影里的那圈 0.5px，调用处不再加 border 或第二层 shadow；强制颜色模式下投影不显示，改画一圈轮廓（A11Y-021）。
 * 只在需要分组时用
 */
export function Panel({ children, className, as: As = "section", ...rest }: { children: React.ReactNode; className?: string; as?: "section" | "div" } & React.HTMLAttributes<HTMLElement>) {
  return (
    <As className={cn("rounded-(--aui-radius-lg) bg-(--aui-surface) p-5 shadow-(--aui-shadow-card) forced-colors:outline", className)} {...rest}>
      {children}
    </As>
  );
}

/**
 * 面板标题行：和页头同一套排法，标题行与小号控件同高（32px），右侧操作对着标题行居中。
 * 标题用分组标题一档（16px），比页面标题低一级；说明只写一句，低频的解释放进 hint，以「i」图标的悬停提示给出。
 */
/** hideTitle：面板上方的页签已经写了同一个名字时传，标题只留给读屏，说明顶到标题的位置 */
export function PanelHeader({ title, description, hint, hideTitle, children }: { title: string; description?: React.ReactNode; hint?: React.ReactNode; hideTitle?: boolean; children?: React.ReactNode }) {
  const tip = hint && <HintIcon label={`${title}说明`}>{hint}</HintIcon>;
  return (
    <div className="mb-group flex flex-wrap items-start justify-between gap-x-3 gap-y-item">
      <div className="min-w-0">
        <h2 className={hideTitle ? "sr-only" : "type-section-title flex min-h-8 items-center gap-1.5"}>
          {title}
          {!hideTitle && tip}
        </h2>
        {hideTitle ? (
          <p className="type-note flex min-h-8 items-center gap-1.5">
            {description}
            {tip}
          </p>
        ) : (
          description && <p className="type-note text-balance">{description}</p>
        )}
      </div>
      {children && <div className="flex min-h-8 flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

/** 触屏上把小图标按钮的可点范围撑到 44×44px，不改看上去的大小 */
export const TOUCH_ICON =
  "relative pointer-coarse:before:absolute pointer-coarse:before:top-1/2 pointer-coarse:before:left-1/2 pointer-coarse:before:size-11 pointer-coarse:before:-translate-1/2";

/**
 * 「i」提示：把低频的解释文字收起来，悬停或键盘聚焦时出现，读屏把它当作按钮名之后的描述读出。
 * 只放解释，不放业务数据和操作入口；常用信息要直接显示。
 */
export function HintIcon({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" aria-label={label} className={cn(TOUCH_ICON, "focus-ring inline-flex size-5 shrink-0 items-center justify-center rounded-full text-(--semantic-color-text-secondary) hover:text-foreground")}>
          <InfoIcon className="size-3.5" aria-hidden />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs text-balance">{children}</TooltipContent>
    </Tooltip>
  );
}

/**
 * 分组区块：不带框的一组内容，只有一个安静的标题（16px）和可选的右侧操作。
 * 区块自带 section 上间距（32px，容器里第一个不带），放在不设 gap 的容器里，区块里的条目之间用 item / group 间距或细线；不要在区块外面再套面板。
 * 用在设置页、详情页这类一列往下排的内容；需要和别的面板并排、整块能单独操作时才用 Panel。
 */
export function Section({ title, description, hint, actions, children, className, id }: { title?: string; description?: React.ReactNode; hint?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string; id?: string }) {
  return (
    <section aria-labelledby={title && id ? `${id}-title` : undefined} id={id} className={cn("min-w-0 not-first:mt-section", className)}>
      {title && (
        <div className="mb-3 flex flex-wrap items-start justify-between gap-x-3 gap-y-item">
          <div className="min-w-0">
            <h2 id={id ? `${id}-title` : undefined} className="type-section-title flex min-h-8 items-center gap-1.5">
              {title}
              {hint && <HintIcon label={`${title}说明`}>{hint}</HintIcon>}
            </h2>
            {description && <p className="type-note text-balance">{description}</p>}
          </div>
          {actions && <div className="flex min-h-8 flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/**
 * 工具栏 / 筛选条：左边筛选和搜索，右边视图切换和次要操作，控件统一 32px 高、8px 间距；放不下时整项换行，不挤压。
 * 主操作不放这里，放页头（PageActions）。超过三个次要操作时其余收进 MoreMenu。
 */
export function Toolbar({ children, end, className, label }: { children?: React.ReactNode; end?: React.ReactNode; className?: string; label?: string }) {
  return (
    <div role={label ? "toolbar" : undefined} aria-label={label} className={cn("flex flex-wrap items-center gap-x-group gap-y-item pb-3", className)}>
      {children && <div className="flex min-w-0 flex-1 flex-wrap items-center gap-item">{children}</div>}
      {end && <div className="ms-auto flex flex-wrap items-center gap-item">{end}</div>}
    </div>
  );
}

/**
 * 统计卡：指标名、数值、说明三行，行距照 affectUI stat-card-clean（13/20 的指标名，数值最大 24px，说明 12px）。
 * 外层网格给卡片等宽列。字号随卡片宽度调整，长金额可换行，保留小数位。tone 给说明上色并配图标，状态不只靠颜色。
 */
export function Stat({ label, value, note, tone }: { label: string; value: React.ReactNode; note?: React.ReactNode; tone?: "warn" | "error" }) {
  const ToneIcon = tone === "warn" ? TriangleAlertIcon : tone === "error" ? CircleAlertIcon : null;
  return (
    <Panel className="@container min-w-0 px-4 pt-3.5 pb-4">
      <p className="text-[13px] leading-5 text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-[length:clamp(1.25rem,15cqi,1.5rem)] leading-[1.3] font-semibold tracking-tight tabular-nums [overflow-wrap:anywhere]">{value}</p>
      {note && (
        <p className={cn("mt-1 flex items-start gap-1 text-xs leading-5", tone === "warn" ? "text-(--console-text-warning)" : tone === "error" ? "text-destructive" : "text-muted-foreground")}>
          {ToneIcon && <ToneIcon className={cn("mt-0.75 size-3.5 shrink-0", tone === "warn" && "text-(--semantic-color-feedback-warning)")} aria-hidden />}
          <span className="min-w-0 text-balance">{note}</span>
        </p>
      )}
    </Panel>
  );
}

const STATE = "flex items-start gap-3 py-4 sm:gap-4";
const STATE_TILE = "flex size-9 shrink-0 items-center justify-center rounded-md";
const STATE_TEXT = "flex min-h-9 min-w-0 flex-col items-start justify-center gap-1 text-start";

/**
 * 空状态：图标块、标题、说明和下一步，按所在空间选大小（不按空的原因）：
 * - card（默认）：面板、列表里的一块空，靠左排成一组，左缘和容器里的标题、筛选对齐，高度跟着内容走；
 * - page：整页或大面板只剩空状态时，整组居中，放在区域偏上（约 40% 处），图标块大一号；
 * - row：列表里一小段空（如「还没有待接受的邀请」），一行浅灰字，不放图标和说明，action 只放链接或 ghost 按钮。
 * 标题写状态（「还没有工单」「没有符合筛选的订单」），说明只写一句怎么开始或怎么改，搜索、筛选无结果时给「清除筛选」。
 * 图标块取当前模块的浅色（弹窗里是中性色）。
 */
export function EmptyState({ icon: Icon, title, description, action, size = "card" }: { icon: React.ComponentType<{ className?: string }>; title: string; description?: string; action?: React.ReactNode; size?: "page" | "card" | "row" }) {
  if (size === "row") {
    return (
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 text-sm text-muted-foreground">
        <p className="text-balance">{title}</p>
        {action}
      </div>
    );
  }
  if (size === "page") {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-4 pt-8 pb-[max(2rem,12vh)] text-center">
        <span className="flex size-12 items-center justify-center rounded-lg bg-(--nav-soft) text-(--nav-ink)">
          <Icon className="size-6" />
        </span>
        <p className="mt-group font-medium text-balance">{title}</p>
        {description && <p className="mt-tight max-w-prose text-sm text-balance text-muted-foreground">{description}</p>}
        {action && <div className="mt-group flex flex-wrap justify-center gap-item">{action}</div>}
      </div>
    );
  }
  return (
    <div className={STATE}>
      <span className={cn(STATE_TILE, "bg-(--nav-soft) text-(--nav-ink)")}>
        <Icon className="size-5" />
      </span>
      <div className={STATE_TEXT}>
        <p className="font-medium text-balance">{title}</p>
        {description && <p className="max-w-prose text-sm text-balance text-muted-foreground">{description}</p>}
        {action && <div className="mt-2">{action}</div>}
      </div>
    </div>
  );
}

/** 加载失败：版式同空状态。重试以外的出路（如清除筛选）经 action 传入，和「重试」排在同一行 */
export function ErrorState({ error, onRetry, action }: { error: unknown; onRetry?: () => void; action?: React.ReactNode }) {
  return (
    <div role="alert" className={STATE}>
      <span className={cn(STATE_TILE, "bg-(--semantic-color-feedback-error-soft) text-destructive")}>
        <TriangleAlertIcon className="size-5" />
      </span>
      <div className={STATE_TEXT}>
        <p className="font-medium text-balance">没有加载出来</p>
        <p className="max-w-prose text-sm text-balance text-muted-foreground [overflow-wrap:anywhere]">
          {error instanceof ApiError ? errorText(error) : "网络或服务暂时不可用。"}
        </p>
        {(onRetry || action) && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {onRetry && (
              <Button variant="outline" size="sm" onClick={onRetry}>
                重试
              </Button>
            )}
            {action}
          </div>
        )}
      </div>
    </div>
  );
}

export function LoadingRows({ rows = 6 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-3" aria-busy="true" aria-label="加载中">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-12 w-full animate-none rounded-md bg-muted motion-safe:animate-pulse" />
      ))}
    </div>
  );
}

/**
 * 路由切换时的加载态（loading.tsx）：页头占位和 PageHeader 同高同位，换成真实页面时标题不动；
 * aside 是接待设置的分组导航，宽屏竖排在左（列宽与 reception-frame 相同），窄屏在页头下横排，
 * 五枚等分这一行、每枚最宽 7rem，高度不随宽度变。
 * settings 是商户设置：整块收进和 settings-frame 相同的居中限宽区域，页头下是同一套两栏网格，换成设置页时标题、分组导航和内容的左缘都不动（TC-SET-020）；
 * 六枚导航占位和真实导航项同高，lg 起竖排在左侧 200px 列；窄屏是页头下一个下拉框高的占位。限宽和列宽改动时与 settings-frame 一起改。
 */
export function RouteSkeleton({ aside = false, settings = false }: { aside?: boolean; settings?: boolean }) {
  const bar = "animate-none bg-muted motion-safe:animate-pulse";
  return (
    <SkeletonReveal>
      <PageScroll>
        <div aria-busy="true" className={settings ? "mx-auto xl:max-w-[calc(200px+1.5rem+48rem+1.5rem+20rem)]" : undefined}>
          <span className="sr-only">正在打开页面</span>
          <div className="pb-3 md:pb-4" aria-hidden>
            <Skeleton className={cn(bar, "h-9 w-40")} />
            <Skeleton className={cn(bar, "h-4 w-64 max-w-full md:mt-0.5 md:h-5")} />
          </div>
          {settings ? (
            <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[200px_minmax(0,48rem)] lg:gap-x-6" aria-hidden>
              <Skeleton className={cn(bar, "h-11 w-full lg:hidden")} />
              <div className="hidden min-w-0 flex-col gap-1 lg:flex">
                {Array.from({ length: 6 }, (_, i) => (
                  <Skeleton key={i} className={cn(bar, "h-10 w-full min-w-0")} />
                ))}
              </div>
              <LoadingRows />
            </div>
          ) : aside ? (
            <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[224px_minmax(0,1fr)] xl:gap-6" aria-hidden>
              <div className="flex min-w-0 gap-1 xl:flex-col">
                {Array.from({ length: 5 }, (_, i) => (
                  <Skeleton key={i} className={cn(bar, "h-9 w-28 min-w-0 xl:h-13.5 xl:w-full")} />
                ))}
              </div>
              <Panel as="div">
                <LoadingRows />
              </Panel>
            </div>
          ) : (
            <LoadingRows />
          )}
        </div>
      </PageScroll>
    </SkeletonReveal>
  );
}

/** 包住 loading.tsx 的骨架：页面内容到达时，骨架盖在已经到位的内容上淡出（motion.css 的 vt-reveal），不闪白、不跳 */
export function SkeletonReveal({ children }: { children: React.ReactNode }) {
  return (
    <ViewTransition exit="vt-reveal" default="none">
      {children}
    </ViewTransition>
  );
}

/**
 * 不走 Suspense 的加载（组件里用 react-query 取数）包骨架用，效果同 SkeletonReveal：数据到了、骨架换成内容的那一刻，
 * 在骨架原来的位置留一份拷贝盖在内容上淡出（motion.css 的 skeleton-fade），不闪白、不跳。
 * 拷贝挂在 body 上一层铺满视口的固定层里、按原位置摆放并裁到所在滚动区以内，页面自己的 DOM 结构不变；整块离开页面（换路由、关面板）时不留，
 * 减少动态效果时直接替换。骨架要和成品同尺寸（028），否则淡出时会看到错位。
 */
export function SkeletonFade({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = ref.current;
    return () => {
      // 布局副作用的清理在 React 摘掉这段 DOM 之前执行，这时还量得到骨架的位置
      const parent = host?.parentElement;
      if (!host || !parent || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const parts = [...host.children].map((el) => ({ el, box: el.getBoundingClientRect() })).filter((p) => p.box.width > 0 && p.box.height > 0);
      if (!parts.length) return;
      const clip = scrollport(parent)?.getBoundingClientRect();
      queueMicrotask(() => {
        // 开发模式的严格模式会先假卸载再挂回：骨架还在页面上时不做
        if (!parent.isConnected || host.isConnected) return;
        const layer = document.createElement("div");
        layer.className = "skeleton-fade";
        layer.setAttribute("aria-hidden", "true");
        layer.inert = true;
        if (clip) layer.style.clipPath = `inset(${clip.top}px ${innerWidth - clip.right}px ${innerHeight - clip.bottom}px ${clip.left}px)`;
        for (const { el, box } of parts) {
          const copy = el.cloneNode(true) as HTMLElement;
          Object.assign(copy.style, { position: "absolute", top: `${box.top}px`, left: `${box.left}px`, width: `${box.width}px`, height: `${box.height}px`, margin: "0", boxSizing: "border-box" });
          layer.append(copy);
        }
        const done = () => layer.remove();
        layer.addEventListener("animationend", (e) => e.target === layer && done());
        setTimeout(done, 1000);
        document.body.append(layer);
      });
    };
  }, []);
  return (
    <div ref={ref} className="contents">
      {children}
    </div>
  );
}

/** 最近一层会裁切内容的滚动区；没有时返回 null（按视口裁） */
function scrollport(el: HTMLElement): HTMLElement | null {
  for (let node: HTMLElement | null = el; node && node !== document.body; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY !== "visible") return node;
  }
  return null;
}

function rolesText(perm: Permission) {
  return rolesWith(perm).map((r) => ROLE_LABEL[r]).join("、");
}

/** 整页受限：服务端照样鉴权，这里给无权成员一句说明（REQ-PERM-001） */
export function RequirePerm({ perm, children }: { perm: Permission; children: (me: Me) => React.ReactNode }) {
  const me = useMe();
  if (me.isPending) return <LoadingRows />;
  if (me.isError) return <ErrorState error={me.error} onRetry={() => me.refetch()} />;
  if (!me.data.active.permissions.includes(perm)) {
    return (
      <EmptyState
        size="page"
        icon={LockIcon}
        title={`这个页面只对${rolesText(perm)}开放`}
        description={`你在「${me.data.active.merchantName}」的角色是${ROLE_LABEL[me.data.active.role]}。需要时请联系管理员调整角色。`}
        action={
          <Button asChild variant="outline">
            <Link href="/wb">返回工作台</Link>
          </Button>
        }
      />
    );
  }
  return <>{children(me.data)}</>;
}
