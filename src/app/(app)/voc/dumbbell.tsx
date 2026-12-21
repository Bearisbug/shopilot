// 哑铃图的一行（voc2 方案 §5.1 W5）：平时和本周两个点连一条线，同一个颜色的两个深浅；数字写在旁边，图只看方向和距离。
import { cn } from "@/lib/utils";

export function Dumbbell({ base, now, max, label, className }: { base: number; now: number; /** 同一组各行共用的最大值，各行才能互相比较 */ max: number; label: string; className?: string }) {
  const pos = (v: number) => `${Math.min(100, (v / (max || 1)) * 100)}%`;
  const left = Math.min(base, now);
  return (
    <span role="img" aria-label={label} className={cn("relative block h-4 min-w-16", className)}>
      <span className="absolute inset-x-1.5 top-1/2 h-px -translate-y-1/2 bg-border" />
      <span className="absolute inset-x-1.5 inset-y-0">
        <span className="absolute top-1/2 h-0.5 -translate-y-1/2 bg-(--semantic-color-data-viz-series-1)/45" style={{ left: pos(left), width: `calc(${pos(Math.max(base, now))} - ${pos(left)})` }} />
        <span className="absolute top-1/2 size-2 -translate-1/2 rounded-full bg-(--semantic-color-data-viz-series-1)/45 ring-2 ring-card" style={{ left: pos(base) }} />
        <span className="absolute top-1/2 size-2.5 -translate-1/2 rounded-full bg-(--semantic-color-data-viz-series-1) ring-2 ring-card" style={{ left: pos(now) }} />
      </span>
    </span>
  );
}
