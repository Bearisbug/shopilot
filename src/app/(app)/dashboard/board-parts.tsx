"use client";

// 看板与今日看板共用的版式部件：面板、图标签、摘要条、图例、面板内的空态、页头事实行、窄容器里的表格堆叠。
import type { LucideIcon } from "lucide-react";
import { Fragment } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { unitGroups } from "./dashboard-lib";

export type Hue = "blue" | "green" | "amber" | "orange" | "red" | "pink" | "purple" | "teal" | "cyan";

/** 线形图标配同色相浅底，写法与工单、订单的统计条一致 */
export function IconChip({ icon: Icon, hue, className }: { icon: LucideIcon; hue: Hue; className?: string }) {
  return (
    <Icon
      aria-hidden
      className={cn("size-6 shrink-0 rounded-sm p-1", className)}
      style={{ color: `var(--semantic-color-dashboard-${hue}-text)`, backgroundColor: `var(--semantic-color-dashboard-${hue}-soft)` }}
    />
  );
}

/** 一块内容一张面板：标题行（图标、标题、口径说明、操作）在上，内容在下；面板里不再套卡片，分组用留白和细线。面板靠标题分层，不另起地标 */
export function Block({
  title,
  description,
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
  icon?: LucideIcon;
  hue?: Hue;
  level?: 2 | 3;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
} & Omit<React.HTMLAttributes<HTMLElement>, "title">) {
  const Heading = level === 2 ? "h2" : "h3";
  return (
    <section className={cn("min-w-0 rounded-(--semantic-radius-lg) bg-card p-4 shadow-field md:p-5", className)} {...rest}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 items-start gap-2.5">
          {icon && <IconChip icon={icon} hue={hue} />}
          <div className="min-w-0">
            <Heading className="text-base leading-6 font-semibold">
              {title}
            </Heading>
            {description && <p className="mt-0.5 max-w-prose text-xs leading-5 text-balance text-muted-foreground tabular-nums">{description}</p>}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

/** 页面里一组面板的小标题 */
export function SectionHeading({ title, description, id }: { title: string; description?: string; id?: string }) {
  return (
    <div className="px-1 pt-4">
      <h2 id={id} className="text-base leading-6 font-semibold">
        {title}
      </h2>
      {description && <p className="mt-0.5 max-w-prose text-xs leading-5 text-balance text-muted-foreground tabular-nums">{description}</p>}
    </div>
  );
}

// 摘要条的外框、栅格、格子；摘要条与它的等待骨架共用，骨架的盒子不会和真实内容错位
const STRIP_FRAME = "@container overflow-clip rounded-(--semantic-radius-lg) bg-card shadow-field";
const STRIP_GRID = "grid gap-(--semantic-layout-hairline) bg-border";
const STRIP_CELL = "row-span-3 grid min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_1fr] gap-y-1 bg-card p-4 supports-[grid-template-rows:subgrid]:grid-rows-subgrid md:px-5";

/**
 * 摘要条：一排指标共用一张面板，格间一条细线（宽度取 brand 的 hairline）。标签、数字、说明三行跨格对齐（subgrid），
 * 说明长短不一时数字仍在同一条基线上。列数由调用处按容器宽度给（className），每行要排满；
 * frameClassName 加在外框上，用来把摘要条放进页面栅格、让它撑满所在的行。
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
  className,
}: {
  icon?: LucideIcon;
  hue?: Hue;
  label: React.ReactNode;
  value: React.ReactNode;
  note?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn(STRIP_CELL, className)}>
      <dt className="flex items-center gap-2 text-[13px] leading-6 font-medium text-muted-foreground">
        {icon && hue && <IconChip icon={icon} hue={hue} />}
        <span className="min-w-0 text-balance">{label}</span>
      </dt>
      <dd className="text-2xl leading-8 font-semibold tracking-tight tabular-nums">{typeof value === "string" ? <UnitValue text={value} /> : value}</dd>
      <dd className="text-xs leading-5 text-balance text-muted-foreground tabular-nums">{note}</dd>
    </div>
  );
}

/**
 * 摘要条的等待骨架：三个类名参数与 KpiStrip、Kpi 的含义相同，传同一组值时两者版式一致。
 * 每格按标签 24、数字 32、两行说明 40 的盒子占位；减少动态效果时脉冲静止。
 */
export function KpiStripSkeleton({ cells, className, frameClassName, cellClassName }: { cells: number; className?: string; frameClassName?: string; cellClassName?: string }) {
  const bar = "animate-none motion-safe:animate-pulse";
  return (
    <div className={cn(STRIP_FRAME, frameClassName)}>
      <div className={cn(STRIP_GRID, className)}>
        {Array.from({ length: cells }, (_, i) => (
          <div key={i} className={cn(STRIP_CELL, cellClassName)}>
            <Skeleton className={cn(bar, "h-6 w-28")} />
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

/** 样本不足时占数字的位置：比数字小一号、不加粗到抢眼，行高跟随所在的数字行 */
export function Insufficient() {
  return <span className="text-base font-medium tracking-normal text-muted-foreground">数据不足</span>;
}

/** 面板里的空态：靠左排在内容该在的位置，写清为什么是空的和接下来会怎样；整页空态仍用 EmptyState */
export function Vacant({ icon: Icon, title, description, action, className }: { icon: LucideIcon; title: string; description?: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex items-start gap-3 rounded-md bg-muted p-4", className)}>
      <Icon aria-hidden className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
      <div className="min-w-0">
        <p className="text-sm font-medium text-balance">{title}</p>
        {description && <p className="mt-0.5 max-w-prose text-[13px] leading-5 text-balance text-muted-foreground tabular-nums">{description}</p>}
        {action && <div className="mt-3">{action}</div>}
      </div>
    </div>
  );
}

/** 页头标题下的事实行：每项一个词组，放不下时整项换行，不会把一个字单独甩到下一行 */
export function Facts({ items }: { items: Array<string | false | null | undefined> }) {
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-0.5">
      {items.filter(Boolean).map((item) => (
        <span key={item as string}>{item}</span>
      ))}
    </span>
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
export function SeriesSwatch({ index, striped = true }: { index: number; striped?: boolean }) {
  return <span className={cn("size-2.5 shrink-0 rounded-sm", striped && index === 0 ? SERIES_STRIPED : SERIES_BG[index])} aria-hidden="true" />;
}

/** 图例：整项不折行，放不下时整项换到下一行 */
export function Legend({ items, striped = true, className }: { items: string[]; striped?: boolean; className?: string }) {
  return (
    <ul className={cn("flex flex-wrap items-center gap-x-4 gap-y-1.5", className)} aria-label="图例">
      {items.map((label, i) => (
        <li key={label} className="inline-flex items-center gap-1.5 text-xs leading-5 whitespace-nowrap">
          <SeriesSwatch index={i} striped={striped} />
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
