"use client";

// 市场、产品、售后页里各块共用的小件：一行摘要句、一句话加一个动作的空状态、可排序的表头、带平时竖线的横条、
// 按可靠程度写的问题率与倍数、可点的数字、一句原话。
import { ArrowDownIcon, ArrowUpDownIcon, RotateCcwIcon } from "lucide-react";
import { useState } from "react";
import { ErrorState } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { TableHead } from "@/components/ui/table";
import type { VocFacetQuote } from "@/contracts/voc-facets";
import type { VocImpactLite, VocIssueRow, VocMeasure } from "@/contracts/voc-v2";
import { PLATFORM_LABEL } from "@/lib/format";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { TOUCH, DASH, ratioText, valueText } from "./voc-fmt";
import type { VocParams } from "./voc-lib";
import { PanelSkeleton, VocPanel } from "./voc-parts";
import { LowTag, Money } from "./voc-tags";

/** 摘要句里的时段叫法：近几周照写，自选起止日写「这段时间」 */
export const periodWord = (params: VocParams) => (params.query.from && params.query.to ? "这段时间" : params.query.weeks === 1 ? "最近一个整周" : `近 ${params.query.weeks} 周`);

/** 每块顶上的一行摘要句：几项之间用间隔分开，窄了折行 */
export function LensSummary({ children, className }: { children: React.ReactNode; className?: string }) {
  return <p className={cn("flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm text-pretty text-(--semantic-color-text-secondary) tabular-nums", className)}>{children}</p>;
}

/** 空状态：一句话加一个动作，不占一整块面板 */
export function LensEmpty({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-2 rounded-(--semantic-radius-lg) border border-line px-4 py-2 text-sm text-(--semantic-color-text-secondary)">
      <p className="min-w-0 text-pretty tabular-nums [overflow-wrap:anywhere]">{children}</p>
      {action}
    </div>
  );
}

/** 「这段时间没数据」时的动作：还没看到最长的 12 周就换成近 12 周；已经是 12 周而带着别的筛选时恢复默认 */
export function WidenAction({ params }: { params: VocParams }) {
  const widest = !params.query.from && params.query.weeks === 12;
  if (!widest)
    return (
      <Button variant="outline" size="sm" onClick={() => params.setFilter({ weeks: 12 })}>
        换成近 12 周
      </Button>
    );
  return Object.values(params.filters).some(Boolean) ? <ResetAction params={params} /> : null;
}

export function ResetAction({ params }: { params: VocParams }) {
  return (
    <Button variant="outline" size="sm" onClick={params.resetFilter}>
      <RotateCcwIcon />
      恢复默认筛选
    </Button>
  );
}

/** 一块的取数状态：没读到给重试，还在读给占位；读到了返回 null，由调用处接着画 */
export function lensPending(q: { data: unknown; isError: boolean; error: unknown; refetch: () => unknown }, rows = 5): React.ReactNode | null {
  if (q.data) return null;
  if (q.isError)
    return (
      <VocPanel>
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      </VocPanel>
    );
  return <PanelSkeleton rows={rows} />;
}

export type Sort<K extends string> = { key: K; set: (k: K) => void };
/** 表头点一下按这一列从大到小排；只有一个方向（排行都是看最大的） */
export function useSort<K extends string>(initial: K): Sort<K> {
  const [key, set] = useState<K>(initial);
  return { key, set };
}

export function SortHead<K extends string>({ sort, by, children, className }: { sort: Sort<K>; by: K; children: React.ReactNode; className?: string }) {
  const active = sort.key === by;
  const Icon = active ? ArrowDownIcon : ArrowUpDownIcon;
  return (
    <TableHead numeric aria-sort={active ? "descending" : "none"} className={cn("group/sort", className)}>
      {/* 排序箭头挂在列名左边、不占列宽：列名的右缘和下面的数字对齐。没在排的列平时不显示箭头，指到表头或键盘聚焦才出现；触屏没有悬停，一直显示 */}
      <span className="relative inline-flex items-center justify-end">
        <button
          type="button"
          aria-label={active ? "现在按这一列从大到小排" : "按这一列从大到小排"}
          aria-pressed={active}
          onClick={() => sort.set(by)}
          className={cn(
            "focus-ring absolute right-full inline-flex size-5 items-center justify-center rounded-sm hover:text-foreground focus-visible:opacity-100",
            // 触屏的可点范围 44px，只往左撑，不盖住右边列名上的口径按钮
            "pointer-coarse:before:absolute pointer-coarse:before:top-1/2 pointer-coarse:before:right-0 pointer-coarse:before:size-11 pointer-coarse:before:-translate-y-1/2",
            active ? "text-foreground" : "text-muted-foreground opacity-0 group-hover/sort:opacity-100 pointer-coarse:opacity-100",
          )}
        >
          <Icon className="size-3.5" aria-hidden />
        </button>
        {children}
      </span>
    </TableHead>
  );
}

export type IssueSortKey = "ratio" | "count" | "rate" | "amount";
const sortValue = (r: VocIssueRow, key: IssueSortKey): number =>
  key === "count" ? r.measure.count : key === "rate" ? (r.measure.basis === "rate" ? (r.measure.value ?? -1) : -1) : key === "amount" ? (r.impact?.amount.cny ?? -1) : (r.measure.ratio ?? -1);

/** 问题行的排序：样本少、算不了的排在够样本的后面；同一档里按选的那一列从大到小，再按会话数 */
export function sortIssueRows(rows: VocIssueRow[], key: IssueSortKey): VocIssueRow[] {
  const tier = (r: VocIssueRow) => (key === "count" || key === "amount" ? 0 : r.measure.reliability === "ok" ? 0 : r.measure.reliability === "low" ? 1 : 2);
  return [...rows].sort((a, b) => tier(a) - tier(b) || sortValue(b, key) - sortValue(a, key) || b.measure.count - a.measure.count);
}

/** 同一基线的横条：长度按同组最大的一项归一，竖线是平时；数字在旁边的列里，条只看长短 */
export function BaseBar({ value, base, max, className }: { value: number; base?: number | null; max: number; className?: string }) {
  const at = (v: number) => `${Math.min(100, (v / (max || 1)) * 100)}%`;
  return (
    <span aria-hidden="true" className={cn("relative block h-1.5 min-w-16 rounded-full bg-muted", className)}>
      {value > 0 && <span className="block h-full min-w-1 rounded-full bg-(--viz-1)" style={{ width: at(value) }} />}
      {base != null && <span className="absolute -inset-y-0.5 w-0.5 -translate-x-1/2 rounded-full bg-foreground/70" style={{ left: at(base) }} />}
    </span>
  );
}

/** 横条图例：本期的条和平时的竖线 */
export function BaseBarLegend({ now = "本期", base = "平时", className }: { now?: string; base?: string; className?: string }) {
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground", className)}>
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden className="h-1.5 w-3 rounded-full bg-(--viz-1)" />
        {now}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden className="mx-1 h-3 w-0.5 rounded-full bg-foreground/70" />
        {base}
      </span>
    </span>
  );
}

const ink = (m: VocMeasure) => (m.reliability === "ok" ? undefined : "text-muted-foreground");

/** 问题率：按段数判的（发货不够）写「—」，原因在悬停提示里；样本少的变灰 */
export function RateText({ m }: { m: VocMeasure }) {
  if (m.basis !== "rate" || m.value === null)
    return (
      <span className="text-muted-foreground" title={m.note === "发货不够" ? "发货不够，算不了问题率" : "算不了问题率"}>
        {DASH}
        <span className="sr-only">{m.note === "发货不够" ? "发货不够" : "算不了"}</span>
      </span>
    );
  return <span className={ink(m)}>{valueText(m)}</span>;
}

/** 比平时的倍数：没有平时写「—」和原因；样本少的变灰并带「样本少」 */
export function RatioText({ m }: { m: VocMeasure }) {
  if (m.ratio === null)
    return (
      <span className="text-muted-foreground">
        {DASH}
        <span className="block text-xs">{m.base === null ? "还没有可比的 4 周" : "平时是 0"}</span>
      </span>
    );
  return (
    <span className={cn("inline-flex items-center justify-end gap-1.5", ink(m))}>
      {m.reliability === "low" && <LowTag why={m.note} />}
      {ratioText(m.ratio)}
    </span>
  );
}

/** 涉及金额：没对上订单写「—」；对上的订单太少时变灰 */
export function AmountText({ impact }: { impact: VocImpactLite | null }) {
  if (!impact || impact.reliability === "none" || impact.orders === 0)
    return (
      <span className="text-muted-foreground">
        {DASH}
        {impact && <span className="block text-xs">没对上订单</span>}
      </span>
    );
  return <Money value={impact.amount} className={impact.reliability === "low" ? "text-muted-foreground" : undefined} />;
}

export function AfterSalesText({ impact }: { impact: VocImpactLite | null }) {
  if (!impact || impact.reliability === "none") return <span className="text-muted-foreground">{DASH}</span>;
  return <span className={impact.reliability === "low" ? "text-muted-foreground" : undefined}>{num(impact.afterSales)}</span>;
}

/** 可点的数字：点了打开这个数对应的原话列表（列表头的「计入 N 段」等于这个数） */
export function NumButton({ value, label, onClick, className }: { value: number; label: string; onClick: () => void; className?: string }) {
  if (value <= 0) return <span className={cn("text-muted-foreground", className)}>0</span>;
  return (
    <button type="button" aria-label={label} onClick={onClick} className={cn(TOUCH, "focus-ring rounded-sm tabular-nums decoration-1 underline-offset-4 hover:underline", className)}>
      {num(value)}
    </button>
  );
}

/** 点一行里不是按钮、下拉的地方才算点这一行 */
export const rowClick = (open: () => void) => (e: React.MouseEvent<HTMLElement>) => {
  if ((e.target as HTMLElement).closest("button, a, input, select, [role='combobox'], [role='listbox']")) return;
  open();
};
/** 整行可点的表格行：指针变手型，悬停时整行换一层很浅的底色 */
export const ROW_LINK = "cursor-pointer hover:*:bg-(--seg-track)";

/**
 * 表格放不下时按优先级收起次要列（容器查询，面板要带 @container，见 TablePanel）：数字越大越先收，没标的列一直在。
 * 桌面和手机都不出现横向滚动条；收起的数在点行打开的详情里都有
 */
export const COL = {
  2: "@max-lg:hidden",
  3: "@max-2xl:hidden",
  4: "@max-4xl:hidden",
  5: "@max-5xl:hidden",
  6: "@max-6xl:hidden",
} as const;

/** 一句买家原话：原文最多两行，译文一行，下面是平台、市场、日期 */
export function FacetQuote({ q, className }: { q: VocFacetQuote | null; className?: string }) {
  if (!q) return <span className="text-muted-foreground">{DASH}</span>;
  return (
    <figure className={cn("grid max-w-80 min-w-48 gap-0.5 text-[13px] leading-5 whitespace-normal", className)}>
      <blockquote dir="auto" className="line-clamp-2 [overflow-wrap:anywhere]">
        「{q.text}」
      </blockquote>
      {q.zh && q.zh !== q.text && <p className="line-clamp-1 text-muted-foreground [overflow-wrap:anywhere]">{q.zh}</p>}
      <figcaption className="text-xs text-muted-foreground tabular-nums">
        {PLATFORM_LABEL[q.platform]} · {q.market} · {q.day}
      </figcaption>
    </figure>
  );
}
