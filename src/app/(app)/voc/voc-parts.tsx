"use client";

// 买家之声各页签共用的部件（PAGE-VOC）：截断的名称、环比、突增标签、每周迷你条、每周堆叠柱状图、加载占位。
import { useState } from "react";
import { BrandChart, stripes, useBrandColors } from "@/components/charts/chart";
import { useClamped } from "@/components/orders/order-items";
import { Panel } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { VocWeek } from "@/contracts/voc";
import { cn } from "@/lib/utils";
import { axes, num } from "../dashboard/dashboard-lib";
import { Legend } from "../dashboard/dashboard-panels";
import { change, weekEnd } from "./voc-lib";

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

/** 可点的名称（类别、产品、市场）：同样最多两行，截断时悬停或聚焦弹出全名 */
export function NameButton({ text, label, onClick }: { text: string; label: string; onClick: () => void }) {
  const { ref, clamped } = useClamped<HTMLSpanElement>(text);
  const [open, setOpen] = useState(false);
  return (
    <Tooltip open={clamped && open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <Button variant="link" className="h-auto max-w-full justify-start px-0 py-0.5 text-left whitespace-normal" aria-label={label} onClick={onClick}>
          <span ref={ref} className="line-clamp-2 [overflow-wrap:anywhere]">
            {text}
          </span>
        </Button>
      </TooltipTrigger>
      <TooltipContent className="max-w-80 [overflow-wrap:anywhere]">{text}</TooltipContent>
    </Tooltip>
  );
}

/** 环比：问题变多标警示色；前一段数据不够时写「—」 */
export function Change({ total, prev, className }: { total: number; prev: number | null; className?: string }) {
  const c = change(total, prev);
  if (!c) return <span className={cn("text-muted-foreground", className)}>—</span>;
  return <span className={cn("tabular-nums", c.up ? "text-(--semantic-color-feedback-warning)" : "text-muted-foreground", className)}>{c.text}</span>;
}

/** 突增：连续两周都算标「确认」，只有最近一周标「观察」 */
export function SpikeTag({ state }: { state: "observe" | "confirm" }) {
  return state === "confirm" ? (
    <Badge variant="destructive">确认</Badge>
  ) : (
    <Badge className="bg-(--semantic-color-feedback-warning)/12 text-(--semantic-color-feedback-warning)">观察</Badge>
  );
}

/** 每周段数的迷你条：形状看起伏，具体数字给读屏 */
export function Spark({ weeks, values }: { weeks: VocWeek[]; values: number[] }) {
  const max = Math.max(1, ...values);
  return (
    <span role="img" aria-label={`各周段数：${values.map((v, i) => `${weeks[i]?.label ?? ""} ${v}`).join("，")}`} className="flex h-6 w-24 items-end gap-px">
      {values.map((v, i) => (
        <span key={i} className={cn("flex-1 rounded-[1px]", v ? "bg-(--semantic-color-text-link)/75" : "bg-muted")} style={{ height: v ? `${Math.max(12, (v / max) * 100)}%` : "12%" }} />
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

/** 页面加载态：按数字块 + 表格面板的真实版面占位（IA-006） */
export function VocSkeleton() {
  const bar = "animate-none bg-muted motion-safe:animate-pulse";
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="买家之声加载中">
      <Skeleton className={cn(bar, "h-8 w-72 max-w-full")} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className={cn(bar, "h-28 rounded-(--semantic-radius-lg)")} />
        ))}
      </div>
      <Panel as="div" className="flex flex-col gap-3">
        <Skeleton className={cn(bar, "h-6 w-40")} />
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className={cn(bar, "h-11 w-full")} />
        ))}
      </Panel>
    </div>
  );
}
