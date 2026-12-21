// 左右分叉条（voc2 方案 §5.2 功能口碑）：以「问」为中心，左边抱怨、右边夸；长度按同一组里最长的一侧归一，各行可以互相比较。
// 抱怨用暖色、夸用冷色、问用中性灰；三个数在旁边的列里，条只看哪边重。
// 两端色是系列色和卡片底色按 75% 混出来的：暗色下系列色原值太亮（明度 0.84、0.71），混过以后亮暗两套都在 dataviz 校验的明度带里，红绿色弱下也分得开。
import { cn } from "@/lib/utils";

export const DIVERGING = {
  complain: "bg-[color-mix(in_oklab,var(--semantic-color-data-viz-series-3)_75%,var(--card))]",
  ask: "bg-muted-foreground/40",
  praise: "bg-[color-mix(in_oklab,var(--semantic-color-data-viz-series-1)_75%,var(--card))]",
} as const;

/** 一侧的长度：这一侧的数加上「问」的一半 */
export const divergingReach = (r: { ask: number; praise: number; complain: number }) => Math.max(r.complain, r.praise) + r.ask / 2;

export function DivergingBar({ ask, praise, complain, max, className }: { ask: number; praise: number; complain: number; /** 同一组里最大的 divergingReach */ max: number; className?: string }) {
  const half = (v: number) => `${(v / (max || 1)) * 50}%`;
  return (
    <span role="img" aria-label={`抱怨 ${complain} 次，问 ${ask} 次，夸 ${praise} 次`} className={cn("relative block h-2.5 min-w-24", className)}>
      <span className="absolute inset-y-0 right-1/2 flex justify-end gap-0.5" style={{ width: "50%" }}>
        {complain > 0 && <span className={cn("h-full rounded-l-sm", DIVERGING.complain)} style={{ width: `calc(${half(complain)} * 2)` }} />}
        {ask > 0 && <span className={cn("h-full", DIVERGING.ask, complain === 0 && "rounded-l-sm")} style={{ width: `calc(${half(ask / 2)} * 2)` }} />}
      </span>
      <span className="absolute inset-y-0 left-1/2 flex gap-0.5" style={{ width: "50%" }}>
        {ask > 0 && <span className={cn("h-full", DIVERGING.ask, praise === 0 && "rounded-r-sm")} style={{ width: `calc(${half(ask / 2)} * 2)` }} />}
        {praise > 0 && <span className={cn("h-full rounded-r-sm", DIVERGING.praise)} style={{ width: `calc(${half(praise)} * 2)` }} />}
      </span>
      <span aria-hidden className="absolute inset-y-[-3px] left-1/2 w-px bg-(--aui-border-strong)" />
    </span>
  );
}

export function DivergingLegend({ className }: { className?: string }) {
  return (
    <p className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground", className)}>
      {(
        [
          ["抱怨", DIVERGING.complain],
          ["问有没有、怎么用", DIVERGING.ask],
          ["夸", DIVERGING.praise],
        ] as const
      ).map(([label, cls]) => (
        <span key={label} className="inline-flex items-center gap-1.5">
          <span className={cn("size-2.5 rounded-sm", cls)} aria-hidden />
          {label}
        </span>
      ))}
    </p>
  );
}
