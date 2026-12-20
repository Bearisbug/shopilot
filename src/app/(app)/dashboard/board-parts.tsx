"use client";

// 看板与今日看板共用的版式部件：面板、图标签、摘要条、图例、面板内的空态、页头事实行、窄容器里的表格堆叠。
import type { LucideIcon } from "lucide-react";
import { Fragment } from "react";
import { HintIcon } from "@/components/shell/page";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { unitGroups } from "./dashboard-lib";

export type Hue = "blue" | "green" | "amber" | "orange" | "red" | "pink" | "purple" | "teal" | "cyan";

/** 线形图标配同色相浅底，写法与工单、订单的统计条一致；只放在面板标题前 */
export function IconChip({ icon: Icon, hue, className }: { icon: LucideIcon; hue: Hue; className?: string }) {
  return (
    <Icon
      aria-hidden
      className={cn("size-6 shrink-0 rounded-sm p-1", className)}
      style={{ color: `var(--semantic-color-dashboard-${hue}-text)`, backgroundColor: `var(--semantic-color-dashboard-${hue}-soft)` }}
    />
  );
}

/** 指标名前的小图标：16px 线形、取色相的文字档、不带底（affectUI stat-card-clean 的标签图标）；和面板标题的 IconChip 分成两级 */
export function HueIcon({ icon: Icon, hue, className }: { icon: LucideIcon; hue: Hue; className?: string }) {
  return <Icon aria-hidden className={cn("size-4 shrink-0", className)} style={{ color: `var(--semantic-color-dashboard-${hue}-text)` }} />;
}

/**
 * 面板外框：affectUI Clean 卡片的表面，底色、圆角、投影直接读 --aui-surface、--aui-radius-lg、--aui-shadow-card，
 * 边线是投影里的那圈 0.5px，不另加 border；强制颜色模式下投影不显示，改画一圈轮廓（A11Y-021）。
 * Block、今日看板的店铺面板和加载占位共用
 */
export const BLOCK_FRAME = "min-w-0 rounded-(--aui-radius-lg) bg-(--aui-surface) p-4 shadow-(--aui-shadow-card) forced-colors:outline md:p-5";

/**
 * 一块内容一张面板：标题行（图标、标题、一句说明、操作）在上，内容在下；面板里不再套卡片，分组用留白和细线。面板靠标题分层，不另起地标。
 * description 只写一句（看什么、范围）；口径、阈值这类低频解释放 hint，以标题旁的「i」悬停或聚焦给出
 */
export function Block({
  title,
  description,
  hint,
  icon,
  hue = "purple",
  level = 2,
  actions,
  children,
  className,
  ...rest
}: {
  title: string;
  description?: React.ReactNode;
  hint?: React.ReactNode;
  icon?: LucideIcon;
  hue?: Hue;
  level?: 2 | 3;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
} & Omit<React.HTMLAttributes<HTMLElement>, "title">) {
  const Heading = level === 2 ? "h2" : "h3";
  return (
    <section className={cn(BLOCK_FRAME, className)} {...rest}>
      <div className="mb-group flex flex-wrap items-start justify-between gap-x-group gap-y-item">
        <div className="flex min-w-0 items-start gap-2.5">
          {icon && <IconChip icon={icon} hue={hue} />}
          <div className="min-w-0">
            <Heading className="type-section-title flex items-center gap-1.5">
              {title}
              {hint && <HintIcon label={`${title}说明`}>{hint}</HintIcon>}
            </Heading>
            {description && <p className="type-note mt-0.5 max-w-prose text-balance tabular-nums">{description}</p>}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-item">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

/** 页面里一组面板的小标题：和上一组之间多留一段（组间约为组内两倍）；description 写一句范围，口径说明收进 hint 的「i」 */
export function SectionHeading({ title, description, hint, id }: { title: string; description?: string; hint?: string; id?: string }) {
  return (
    <div className="px-1 pt-group">
      <h2 id={id} className="type-section-title flex items-center gap-1.5">
        {title}
        {hint && <HintIcon label={`${title}说明`}>{hint}</HintIcon>}
      </h2>
      {description && <p className="type-note mt-0.5 max-w-prose text-balance tabular-nums">{description}</p>}
    </div>
  );
}

// 摘要条的外框、栅格、格子；摘要条与它的等待骨架共用，骨架的盒子不会和真实内容错位
const STRIP_FRAME = "@container overflow-clip rounded-(--aui-radius-lg) bg-(--aui-surface) shadow-(--aui-shadow-card) forced-colors:outline";
const STRIP_GRID = "grid gap-(--semantic-layout-hairline) bg-border";
const STRIP_CELL = "row-span-3 grid min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_1fr] gap-y-1 bg-(--aui-surface) p-4 supports-[grid-template-rows:subgrid]:grid-rows-subgrid md:px-5";

/**
 * 摘要条：一排指标共用一张面板，格间一条细线（宽度取 brand 的 hairline）。标签、数字、说明三行跨格对齐（subgrid），
 * 说明长短不一时数字仍在同一条基线上。列数由调用处按容器宽度给（className），每行要排满；
 * frameClassName 加在外框上，用来把摘要条放进页面栅格、让它撑满所在的行。
 * 格内三行照 affectUI stat-card-clean：指标名 13/20 带小图标，数值 24/32，说明 12px。
 */
export function KpiStrip({ label, className, frameClassName, children }: { label: string; className?: string; frameClassName?: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label} className={cn(STRIP_FRAME, frameClassName)}>
      <dl className={cn(STRIP_GRID, className)}>{children}</dl>
    </div>
  );
}

export function Kpi({
  icon,
  hue,
  label,
  value,
  note,
  hint,
  className,
}: {
  icon?: LucideIcon;
  hue?: Hue;
  label: string;
  value: React.ReactNode;
  note?: React.ReactNode;
  /** 指标的定义、口径：收进指标名旁的「i」，说明行只留数据 */
  hint?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn(STRIP_CELL, className)}>
      <dt className="flex items-start gap-1.5 text-[13px] leading-5 font-medium text-muted-foreground">
        {icon && hue && <HueIcon icon={icon} hue={hue} className="mt-0.5" />}
        <span className="min-w-0 text-balance">{label}</span>
        {hint && <HintIcon label={`${label}的口径`}>{hint}</HintIcon>}
      </dt>
      {/* 两列排在窄外框里（22rem 到 28rem）时数值降到 20px，「1,234,567 段」这类长数值不顶出格子；行高不变 */}
      <dd className="text-2xl leading-8 font-semibold tracking-tight tabular-nums @[22rem]:text-xl @md:text-2xl">{typeof value === "string" ? <UnitValue text={value} /> : value}</dd>
      <dd className="text-xs leading-5 text-balance text-muted-foreground tabular-nums">{note}</dd>
    </div>
  );
}

/**
 * 摘要条的等待骨架：三个类名参数与 KpiStrip、Kpi 的含义相同，传同一组值时两者版式一致。
 * 每格按标签 20、数字 32、两行说明 40 的盒子占位；减少动态效果时脉冲静止。
 */
export function KpiStripSkeleton({ cells, className, frameClassName, cellClassName }: { cells: number; className?: string; frameClassName?: string; cellClassName?: string }) {
  const bar = "animate-none motion-safe:animate-pulse";
  return (
    <div className={cn(STRIP_FRAME, frameClassName)}>
      <div className={cn(STRIP_GRID, className)}>
        {Array.from({ length: cells }, (_, i) => (
          <div key={i} className={cn(STRIP_CELL, cellClassName)}>
            <Skeleton className={cn(bar, "h-5 w-28")} />
            <Skeleton className={cn(bar, "h-8 w-20")} />
            <Skeleton className={cn(bar, "h-10 w-full")} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** 带单位的数值（「50 分 00 秒」「26 时 5 分」「不超过 3 分 12 秒」）：每组「数值 单位」不拆行，放不下时整组换到下一行，单位不会单独落在行尾 */
export function UnitValue({ text }: { text: string }) {
  return unitGroups(text).map((group, i) => (
    <Fragment key={i}>
      {i > 0 && " "}
      <span className="whitespace-nowrap">{group}</span>
    </Fragment>
  ));
}

/** 样本不足时占数字的位置：用正文字号、不加粗到抢眼，和同排数字同一条基线，行高跟随所在的数字行 */
export function Insufficient() {
  return <span className="text-sm font-medium tracking-normal text-muted-foreground">数据不足</span>;
}

/**
 * 面板里的空态：靠左排在内容该在的位置，写清为什么是空的和接下来会怎样；整页空态仍用 EmptyState。
 * 图标放在当前模块浅色的小块里（affectUI empty-state-clean 的 soft tile），只有标题一行时标题对着图标块居中
 */
export function Vacant({ icon: Icon, title, description, action, className }: { icon: LucideIcon; title: string; description?: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex items-start gap-3 rounded-md bg-muted p-4", className)}>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-(--nav-soft) text-(--nav-ink)">
        <Icon aria-hidden className="size-4" />
      </span>
      <div className="flex min-h-8 min-w-0 flex-col justify-center">
        <p className="text-sm font-medium text-balance">{title}</p>
        {description && <p className="mt-0.5 max-w-prose text-[13px] leading-5 text-balance text-muted-foreground tabular-nums">{description}</p>}
        {action && <div className="mt-3">{action}</div>}
      </div>
    </div>
  );
}

const SERIES_BG = [
  "bg-(--semantic-color-data-viz-series-1)",
  "bg-(--semantic-color-data-viz-series-2)",
  "bg-(--semantic-color-data-viz-series-3)",
  "bg-(--semantic-color-data-viz-series-4)",
  "bg-(--semantic-color-data-viz-series-5)",
  "bg-(--semantic-color-data-viz-series-6)",
];
const SERIES_STRIPED = "bg-[repeating-linear-gradient(135deg,var(--semantic-color-data-viz-series-1)_0_2px,var(--semantic-color-surface-sunken)_2px_4px)]";

/** 图表系列的色块；第一组数据在图上画斜纹，色块同样画斜纹 */
export function SeriesSwatch({ index, striped = true, className }: { index: number; striped?: boolean; className?: string }) {
  return <span className={cn("size-2.5 shrink-0 rounded-sm", striped && index === 0 ? SERIES_STRIPED : SERIES_BG[index], className)} aria-hidden="true" />;
}

/** 图例：短项同排，放不下时整项换到下一行；比一行还长的项在项内换行，色块对着首行（行高 20、色块 10，上移 5） */
export function Legend({ items, striped = true, className }: { items: string[]; striped?: boolean; className?: string }) {
  return (
    <ul className={cn("flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5", className)} aria-label="图例">
      {items.map((label, i) => (
        <li key={label} className="flex min-w-0 items-start gap-1.5 text-xs leading-5 [overflow-wrap:anywhere]">
          <SeriesSwatch index={i} striped={striped} className="mt-1.25" />
          {label}
        </li>
      ))}
    </ul>
  );
}

/**
 * 窄容器里表格改成每行一块（RESP-034）：按包裹层（@container）宽度切，表头隐藏，首列做块标题，
 * 其余列在格内用 ::before 注入列名，列名来自表格 style 上的 --label-N（N 从 2 起）
 */
export const STACK_BELOW_SM =
  "@max-sm:block @max-sm:[&_thead]:hidden @max-sm:[&_tbody]:block @max-sm:[&_tr]:grid @max-sm:[&_tr]:h-auto @max-sm:[&_tr]:grid-cols-[repeat(auto-fit,minmax(5.75rem,1fr))] @max-sm:[&_tr]:py-2 @max-sm:[&_td]:block @max-sm:[&_td]:max-w-none @max-sm:[&_td]:py-1 @max-sm:[&_td]:text-left @max-sm:[&_td]:whitespace-normal @max-sm:[&_td:first-child]:col-span-full @max-sm:[&_td:first-child]:font-medium @max-sm:[&_td:not(:first-child)]:before:block @max-sm:[&_td:not(:first-child)]:before:text-xs @max-sm:[&_td:not(:first-child)]:before:font-normal @max-sm:[&_td:not(:first-child)]:before:text-muted-foreground @max-sm:[&_td:nth-child(2)]:before:content-(--label-2) @max-sm:[&_td:nth-child(3)]:before:content-(--label-3) @max-sm:[&_td:nth-child(4)]:before:content-(--label-4) @max-sm:[&_td:nth-child(5)]:before:content-(--label-5) @max-sm:[&_td:nth-child(6)]:before:content-(--label-6) @max-sm:[&_td:nth-child(7)]:before:content-(--label-7)";
export const STACK_BELOW_LG =
  "@max-lg:block @max-lg:[&_thead]:hidden @max-lg:[&_tbody]:block @max-lg:[&_tr]:grid @max-lg:[&_tr]:h-auto @max-lg:[&_tr]:grid-cols-[repeat(auto-fit,minmax(6rem,1fr))] @max-lg:[&_tr]:py-2 @max-lg:[&_td]:block @max-lg:[&_td]:max-w-none @max-lg:[&_td]:py-1 @max-lg:[&_td]:text-left @max-lg:[&_td]:whitespace-normal @max-lg:[&_td:first-child]:col-span-full @max-lg:[&_td:first-child]:font-medium @max-lg:[&_td:not(:first-child)]:before:block @max-lg:[&_td:not(:first-child)]:before:text-xs @max-lg:[&_td:not(:first-child)]:before:font-normal @max-lg:[&_td:not(:first-child)]:before:text-muted-foreground @max-lg:[&_td:nth-child(2)]:before:content-(--label-2) @max-lg:[&_td:nth-child(3)]:before:content-(--label-3) @max-lg:[&_td:nth-child(4)]:before:content-(--label-4) @max-lg:[&_td:nth-child(5)]:before:content-(--label-5) @max-lg:[&_td:nth-child(6)]:before:content-(--label-6) @max-lg:[&_td:nth-child(7)]:before:content-(--label-7)";
export const stackLabels = (cols: readonly string[]) => Object.fromEntries(cols.map((c, i) => [`--label-${i + 2}`, JSON.stringify(c)])) as React.CSSProperties;
