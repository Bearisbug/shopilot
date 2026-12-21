"use client";

// 迷你折线（voc2 方案 §5.1 W3、W4，§5.2 的「近 8 周」列）：只看起伏，最后一个点加大；突增线画成灰色虚线。
// 不带坐标轴，逐周的数在悬停或聚焦的提示里，读屏读到的是同一串数。
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export type SparkPoint = { label: string; value: number | null };

const W = 96;
const H = 28;
const PAD = 5;

export function Sparkline({ points, line, format, name, className }: { points: SparkPoint[]; /** 突增线（与数值同单位）；不画为 null */ line?: number | null; format: (v: number) => string; name: string; className?: string }) {
  const values = points.map((p) => p.value).filter((v): v is number => v !== null);
  const summary = points.map((p) => `${p.label} ${p.value === null ? "—" : format(p.value)}`).join("，");
  if (values.length < 2) return <span className={cn("block h-7 w-24 text-xs leading-7 text-muted-foreground", className)}>{values.length ? format(values[0]) : "没有数据"}</span>;
  const max = Math.max(...values, line ?? 0) || 1;
  const x = (i: number) => PAD + (i * (W - PAD * 2)) / (points.length - 1);
  const y = (v: number) => H - PAD - (v / max) * (H - PAD * 2);
  // 中间缺数的周断开，不连成直线
  const d = points.reduce((acc, p, i) => (p.value === null ? acc : `${acc}${acc && points[i - 1]?.value !== null ? "L" : "M"}${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`), "");
  const last = points.findLastIndex((p) => p.value !== null);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <svg tabIndex={0} role="img" aria-label={`${name}：${summary}${line != null ? `；突增线 ${format(line)}` : ""}`} viewBox={`0 0 ${W} ${H}`} className={cn("focus-ring h-7 w-24 shrink-0 overflow-visible rounded-sm", className)}>
          {line != null && <line x1={0} x2={W} y1={y(line)} y2={y(line)} strokeWidth={1} strokeDasharray="3 3" className="stroke-(--aui-border-strong)" />}
          <path d={d} fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" className="stroke-(--semantic-color-data-viz-series-1)" />
          <circle cx={x(last)} cy={y(points[last].value as number)} r={4} strokeWidth={2} className="fill-(--semantic-color-data-viz-series-1) stroke-card" />
        </svg>
      </TooltipTrigger>
      <TooltipContent className="tabular-nums">
        <ul className="flex flex-col gap-0.5">
          {points.map((p) => (
            <li key={p.label} className="flex justify-between gap-4">
              <span>{p.label} 那周</span>
              <span>{p.value === null ? "—" : format(p.value)}</span>
            </li>
          ))}
          {line != null && (
            <li className="mt-0.5 flex justify-between gap-4 opacity-80">
              <span>突增线</span>
              <span>{format(line)}</span>
            </li>
          )}
        </ul>
      </TooltipContent>
    </Tooltip>
  );
}
