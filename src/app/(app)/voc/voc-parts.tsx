"use client";

// 买家之声各视图、报告面板共用的部件（PAGE-VOC）：面板与面板标题、模块色图标签、空态、窄容器里的表格堆叠、
// 截断的名称、突增标签、最多的几类问题、每周迷你条、每周堆叠柱状图、加载占位。
import type { LucideIcon } from "lucide-react";
import { useState } from "react";
import { BrandChart, stripes, useBrandColors } from "@/components/charts/chart";
import { useClamped } from "@/components/orders/order-items";
import { HintIcon, Panel } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { VocWeek } from "@/contracts/voc";
import { cn } from "@/lib/utils";
import { axes, num } from "../dashboard/dashboard-lib";
import { Legend } from "../dashboard/dashboard-panels";
import { weekEnd } from "./voc-lib";

/** 买家之声是粉色模块；另外几个色相只用来区分数字条里不同性质的数 */
export type Hue = "pink" | "orange" | "teal" | "purple";

/** 线形图标配同色相的浅底，写法与工单、订单的统计条一致 */
export function ToneIcon({ icon: Icon, hue = "pink", className }: { icon: LucideIcon; hue?: Hue; className?: string }) {
  return (
    <Icon
      aria-hidden
      className={cn("size-6 shrink-0 rounded-sm p-1", className)}
      style={{ color: `var(--semantic-color-dashboard-${hue}-text)`, backgroundColor: `var(--semantic-color-dashboard-${hue}-soft)` }}
    />
  );
}

/** 面板：卡片投影；面板里所有表格的表头统一成 12px 中等字重、36px 高 */
export function VocPanel({ className, ...rest }: React.ComponentProps<typeof Panel>) {
  return <Panel className={cn("min-w-0 p-4 shadow-(--aui-shadow-card) md:p-5 [&_thead_th]:h-9 [&_thead_th]:text-xs [&_thead_th]:font-medium", className)} {...rest} />;
}

/**
 * 整块是一张表的面板：面板内边距收到 8px、单元格左右各 12px，文字仍落在离面板边 20px 的那条线上；
 * 整行可点时悬停底色两端圆角、左右各比文字宽出 12px。面板带 @container，表格按面板宽度收起次要列（lens-parts 的 COL）。
 * 表格以外的内容（标题、表下的说明）自己加 px-3 对到同一条线上
 */
export function TablePanel({ className, ...rest }: React.ComponentProps<typeof Panel>) {
  return <VocPanel className={cn("@container p-2 md:p-2 [&_tbody_tr>*:first-child]:rounded-l-md [&_tbody_tr>*:last-child]:rounded-r-md [&_tr>*]:px-3", className)} {...rest} />;
}

/**
 * 面板标题：标题、一句说明和下面的内容同一条左边线；操作靠右，放不下时折到下一行。
 * description 只写一句（这块看什么、点哪里）；口径、阈值、算法这类低频解释放 hint，以标题旁的「i」悬停或聚焦给出
 */
export function PanelHead({ title, description, hint, children }: { title: string; description?: React.ReactNode; hint?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="mb-group">
      <div className="flex flex-wrap items-center justify-between gap-x-group gap-y-item">
        <h2 className="type-section-title flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere]">
          {title}
          {hint && <HintIcon label={`${title}说明`}>{hint}</HintIcon>}
        </h2>
        {children && <div className="flex flex-wrap items-center gap-item">{children}</div>}
      </div>
      {description && <p className="type-note mt-tight max-w-[84ch] text-pretty">{description}</p>}
    </div>
  );
}

/** 一块面板里上下排的几组（专题与分享左栏的跟踪专题、突增专题、月报）：组间一条细线，不再各套一层面板 */
export const STACKED_GROUP = "min-w-0 not-first:mt-group not-first:border-t not-first:border-line not-first:pt-group";

/** 列表里「草稿」这类待处理状态：警示色浅底，不画框 */
export function DraftTag({ className }: { className?: string }) {
  return <Badge className={cn("bg-(--semantic-color-feedback-warning-soft) text-(--console-text-warning)", className)}>草稿</Badge>;
}

/** 空态：图标、标题、说明和操作靠左排成一组，随内容收拢，不占一整块居中的空面板 */
export function VocEmpty({ icon, title, description, children, className }: { icon: LucideIcon; title: string; description?: React.ReactNode; children?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex max-w-xl items-start gap-3", className)}>
      <ToneIcon icon={icon} className="size-9 rounded-md p-2" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-balance">{title}</p>
        {description && <p className="mt-1 text-sm text-pretty text-muted-foreground">{description}</p>}
        {children && <div className="mt-3 flex flex-col items-start gap-3">{children}</div>}
      </div>
    </div>
  );
}

/**
 * 表格在窄容器里改成每行一块（RESP-034）：表头收起，名称占一整行，其余每格自带列名（CellLabel）。
 * 列多的表用 STACK（容器不到 48rem 时堆叠），三四列的小表用 STACK_SM（不到 28rem 才堆叠）。
 * 用法：面板加 `@container`，Table、TableHeader、TableBody、TableRow 各加对应的类，再给行加一条同断点的 `grid-cols-*`
 */
export const STACK = {
  table: "@max-3xl:block",
  head: "@max-3xl:hidden",
  body: "@max-3xl:block",
  row: "@max-3xl:grid @max-3xl:gap-x-4 @max-3xl:gap-y-2 @max-3xl:py-3 @max-3xl:[&_td]:min-w-0 @max-3xl:[&_td]:p-0 @max-3xl:[&_td]:text-left @max-3xl:[&_td]:whitespace-normal",
} as const;

export const STACK_SM = {
  table: "@max-md:block",
  head: "@max-md:hidden",
  body: "@max-md:block",
  row: "@max-md:grid @max-md:gap-x-4 @max-md:gap-y-2 @max-md:py-3 @max-md:[&_td]:min-w-0 @max-md:[&_td]:p-0 @max-md:[&_td]:text-left @max-md:[&_td]:whitespace-normal",
} as const;

/** 堆叠时每格上方的列名；sm 对应 STACK_SM */
export function CellLabel({ children, sm }: { children: React.ReactNode; sm?: boolean }) {
  return <span className={cn("block text-xs font-normal text-muted-foreground", sm ? "@md:hidden" : "@3xl:hidden")}>{children}</span>;
}

/** 名称最多两行；被截断时可聚焦，悬停或键盘聚焦弹出全名，读屏读到的始终是全名 */
export function Clip({ text, className }: { text: string; className?: string }) {
  const { ref, clamped } = useClamped<HTMLSpanElement>(text);
  const [open, setOpen] = useState(false);
  return (
    <Tooltip open={clamped && open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <span ref={ref} tabIndex={clamped ? 0 : undefined} className={cn("line-clamp-2 min-w-0 [overflow-wrap:anywhere]", clamped && "focus-ring rounded-sm", className)}>
          {text}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-80 [overflow-wrap:anywhere]">{text}</TooltipContent>
    </Tooltip>
  );
}

/** 可点的名称（类别、产品、市场）：墨色中等字重，不画下划线；所在的行整行可点，悬停时行换底色、名称才出下划线。同样最多两行，截断时悬停或聚焦弹出全名 */
export function NameButton({ text, label, onClick }: { text: string; label: string; onClick: () => void }) {
  const { ref, clamped } = useClamped<HTMLSpanElement>(text);
  const [open, setOpen] = useState(false);
  return (
    <Tooltip open={clamped && open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <Button variant="link" className="h-auto max-w-full justify-start px-0 py-0.5 text-left font-medium whitespace-normal text-foreground decoration-1 underline-offset-4" aria-label={label} onClick={onClick}>
          <span ref={ref} className="line-clamp-2 [overflow-wrap:anywhere]">
            {text}
          </span>
        </Button>
      </TooltipTrigger>
      <TooltipContent className="max-w-80 [overflow-wrap:anywhere]">{text}</TooltipContent>
    </Tooltip>
  );
}

/** 突增：连续两周都算标「确认」，只有最近一周标「观察」 */
export function SpikeTag({ state }: { state: "observe" | "confirm" }) {
  return state === "confirm" ? (
    <Badge variant="destructive">确认</Badge>
  ) : (
    <Badge className="bg-(--semantic-color-feedback-warning-soft) text-(--console-text-warning)">观察</Badge>
  );
}

/** 段数最多的几类问题：一类一个标签，名称在前、段数在后；排第一的用模块色浅底，其余用中性浅底 */
export function TopTags({ items }: { items: Array<{ name: string; count: number }> }) {
  if (!items.length) return <span className="text-muted-foreground">—</span>;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {items.map((it, i) => (
        <li key={i} className={cn("inline-flex max-w-full items-baseline gap-1.5 rounded-sm px-1.5 py-0.5 text-xs", i === 0 ? "bg-(--semantic-color-dashboard-pink-soft)" : "bg-secondary")}>
          <span className="min-w-0 [overflow-wrap:anywhere]">{it.name}</span>
          <span className={cn("font-medium tabular-nums", i === 0 ? "text-(--semantic-color-dashboard-pink-text)" : "text-muted-foreground")}>{num(it.count)}</span>
        </li>
      ))}
    </ul>
  );
}

/** 占比条：中性浅轨上一段模块色，长度按最大的一项归一 */
export function ShareBar({ value, max }: { value: number; max: number }) {
  return (
    <span aria-hidden="true" className="block h-1.5 min-w-12 rounded-full bg-muted">
      <span className="block h-full rounded-full bg-(--semantic-color-dashboard-pink-solid)" style={{ width: `${Math.max(4, (value / Math.max(1, max)) * 100)}%` }} />
    </span>
  );
}

/** 每周段数的迷你条：形状看起伏，具体数字给读屏 */
export function Spark({ weeks, values }: { weeks: VocWeek[]; values: number[] }) {
  const max = Math.max(1, ...values);
  return (
    <span role="img" aria-label={`各周段数：${values.map((v, i) => `${weeks[i]?.label ?? ""} ${v}`).join("，")}`} className="flex h-6 w-full max-w-28 min-w-12 items-end gap-px">
      {values.map((v, i) => (
        <span key={i} className={cn("flex-1 rounded-[1px]", v ? "bg-(--semantic-color-dashboard-pink-solid)" : "bg-muted")} style={{ height: v ? `${Math.max(12, (v / max) * 100)}%` : "12%" }} />
      ))}
    </span>
  );
}

export type WeeklySeries = { label: string; data: number[] };

/** 每周堆叠柱状图：第一个系列用斜纹（主数据），配图例；aria-label 带逐周数字 */
export function WeeklyChart({ weeks, series, label, height = 220 }: { weeks: VocWeek[]; series: WeeklySeries[]; label: string; height?: number }) {
  const colors = useBrandColors();
  const totals = weeks.map((_, i) => series.reduce((s, x) => s + (x.data[i] ?? 0), 0));
  return (
    <div className="min-w-0">
      {series.length > 1 && <Legend className="mb-2" items={series.map((s) => s.label)} />}
      {colors ? (
        <BrandChart
          type="bar"
          height={height}
          label={`${label}：${weeks.map((w, i) => `${w.start} 那周 ${totals[i]} 段${series.length > 1 ? `（${series.map((s) => `${s.label} ${s.data[i] ?? 0}`).join("，")}）` : ""}`).join("；")}`}
          data={{
            labels: weeks.map((w) => w.label),
            datasets: series.map((s, i) => ({
              label: s.label,
              data: s.data,
              backgroundColor: i === 0 ? stripes(colors.series[0], colors.surface) : colors.series[i % colors.series.length],
              borderRadius: 4,
              stack: "s",
            })),
          }}
          options={{
            interaction: { mode: "index", intersect: false },
            scales: axes(colors, { stacked: true }),
            plugins: { tooltip: { callbacks: { title: (items) => `${weeks[items[0].dataIndex].start} 至 ${weekEnd(weeks[items[0].dataIndex])} · 共 ${num(totals[items[0].dataIndex])} 段` } } },
          }}
        />
      ) : (
        <div style={{ height }} className="rounded-md bg-muted motion-safe:animate-pulse" aria-hidden />
      )}
    </div>
  );
}

const bar = "animate-none bg-muted motion-safe:animate-pulse";

/** 面板里的加载占位：标题、说明和几行内容，和真实面板同一套内边距（IA-006） */
export function PanelSkeleton({ rows = 4, className }: { rows?: number; className?: string }) {
  return (
    <VocPanel as="div" className={cn("flex flex-col gap-3", className)} aria-busy="true">
      <span className="sr-only">加载中</span>
      <Skeleton className={cn(bar, "h-6 w-32")} />
      <Skeleton className={cn(bar, "h-4 w-2/3")} />
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className={cn(bar, "h-10 w-full")} />
      ))}
    </VocPanel>
  );
}

/** 页面加载态：三个视图的页签条 + 一块面板 */
export function VocSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="买家之声加载中">
      <div className="flex h-10 items-center gap-5 border-b border-border" aria-hidden>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className={cn(bar, "h-4 w-10")} />
        ))}
      </div>
      <PanelSkeleton rows={5} />
    </div>
  );
}
