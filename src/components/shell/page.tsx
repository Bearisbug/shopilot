"use client";

import { PageActionSlot } from "./app-shell";
import { CircleAlertIcon, LockIcon, TriangleAlertIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, ViewTransition } from "react";
import type { Me } from "@/contracts/auth";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useMe } from "@/hooks/use-me";
import { ApiError, errorText } from "@/lib/api";
import { ROLE_LABEL, rolesWith, type Permission } from "@/lib/permissions";
import { cn } from "@/lib/utils";

/**
 * 内容区自身滚动（RESP-007：滚动根槽位恒定）；负右边距与外壳主区的左右内边距（px-3 md:px-6）一致，滚动条贴视口右边。
 * 左边多让 4px：面板带投影，贴左边的面板投影不被滚动容器裁掉（VIS-022）；内容的左缘和宽度不变。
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
  const region = !!scrollLabel && overflows;
  return (
    <div
      ref={ref}
      role={region ? "region" : undefined}
      aria-label={region ? scrollLabel : undefined}
      tabIndex={region ? 0 : undefined}
      className={cn(
        "scroll-y -mr-3 -ml-1 min-h-0 flex-1 pr-3 pb-8 pl-1 md:-mr-6 md:pr-6",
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
 */
export function PageHeader({ title, facts, children, className }: { title: string; facts?: React.ReactNode; children?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-start justify-between gap-x-4 gap-y-2 pb-3 md:pb-4", className)}>
      <div className="min-w-0">
        <h1 className="flex min-h-9 items-center text-xl font-semibold tracking-tight text-balance md:text-2xl">{title}</h1>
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

/** 面板标题行：和页头同一套排法，标题行与小号控件同高（32px），右侧操作对着标题行居中 */
export function PanelHeader({ title, description, children }: { title: string; description?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
      <div className="min-w-0">
        <h2 className="flex min-h-8 items-center text-lg font-semibold text-balance">{title}</h2>
        {description && <p className="text-xs text-balance text-muted-foreground">{description}</p>}
      </div>
      {children && <div className="flex min-h-8 flex-wrap items-center gap-2">{children}</div>}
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
 * 空状态：图标块、标题、说明和下一步靠左排成一组，高度跟着内容走。
 * 左右不留边，左缘和所在容器里的标题、筛选对齐；图标块取当前模块的浅色（弹窗里是中性色）。
 */
export function EmptyState({ icon: Icon, title, description, action }: { icon: React.ComponentType<{ className?: string }>; title: string; description?: string; action?: React.ReactNode }) {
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
 * 六枚导航占位和真实导航项同高，lg 起竖排在左侧 200px 列，窄屏在页头下横排、六等分这一行。限宽和列宽改动时与 settings-frame 一起改。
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
            <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[200px_minmax(0,1fr)] lg:gap-x-6" aria-hidden>
              <div className="flex min-w-0 gap-1 lg:flex-col">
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
      <div className="flex flex-1 items-center justify-center">
        <Panel as="div" className="w-full max-w-md">
          <EmptyState
            icon={LockIcon}
            title={`这个页面只对${rolesText(perm)}开放`}
            description={`你在「${me.data.active.merchantName}」的角色是${ROLE_LABEL[me.data.active.role]}。需要时请联系管理员调整角色。`}
            action={
              <Button asChild variant="outline">
                <Link href="/wb">返回工作台</Link>
              </Button>
            }
          />
        </Panel>
      </div>
    );
  }
  return <>{children(me.data)}</>;
}
