"use client";

import type { Chart, ChartEvent } from "chart.js";
import { Tooltip as TooltipPrimitive } from "radix-ui";
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { OverlayMotion } from "@/components/ui/overlay-motion";
import { cn } from "@/lib/utils";
import { MENU_SURFACE } from "./menu";

/* 悬停提示：颜色、两层边线、投影、圆角曲线都和下拉菜单同一套（浅色页黑底，暗色页白底），多一个指向目标的箭头。
   两种用法：TipContent 给按钮和文字的说明，字 12；useChartTip 给图表的读数，字 14，圆角 14，和菜单一样大 */

type Side = "top" | "right" | "bottom" | "left";

/** 箭头：长 6、底宽 13，朝下画。面板的灰线在这里断开，顺着箭头绕一圈接回去，外面同样包一圈底色 */
function Arrow(props: React.ComponentProps<"svg">) {
  const line = "M-10 -1.5H-6.5L0 5L6.5 -1.5H10";
  return (
    // 画幅写在 props 后面：Radix 会传自己的 viewBox 进来
    <svg aria-hidden="true" {...props} width="20" height="6" viewBox="-10 0 20 6" preserveAspectRatio="xMidYMid" className={cn("block overflow-visible", props.className)}>
      <path d="M-6.5 -2.5V-1.5L0 5L6.5 -1.5V-2.5Z" fill="var(--ui-menu)" />
      <path d={line} fill="none" stroke="var(--ui-menu)" strokeWidth="3" strokeLinejoin="round" />
      <path d={line} fill="none" stroke="var(--ui-menu-line)" strokeLinejoin="round" />
    </svg>
  );
}

/** 按钮、文字的悬停提示，放在 ui/tooltip 的 Tooltip 里，代替 TooltipContent */
export function TipContent({ className, children, ...props }: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <OverlayMotion kind="pop">
        <TooltipPrimitive.Content data-slot="tooltip-content" collisionPadding={8} arrowPadding={8} className={cn("ds-layer ui-crdc z-50 w-fit max-w-xs rounded-[10px] px-2.5 py-1.5 text-xs font-medium", MENU_SURFACE, className)} {...props}>
          {children}
          <TooltipPrimitive.Arrow asChild width={20} height={6}>
            <Arrow />
          </TooltipPrimitive.Arrow>
        </TooltipPrimitive.Content>
      </OverlayMotion>
    </TooltipPrimitive.Portal>
  );
}

type Row = { text: string; color?: string; /** 鼠标在别的颜色上，这行的字变淡 */ dim?: boolean };

/** 面板：标题一行，下面每行一个色块加文字。side 是面板在目标的哪一边，shift 是箭头离面板中点多远 */
export function TipPanel({ title, rows, side, shift = 0, className, ...props }: { title?: string; rows: readonly Row[]; side: Side; shift?: number } & Omit<React.ComponentProps<"div">, "title">) {
  return (
    <div className={cn("ui-crdc relative w-max rounded-[14px] px-[13px] py-[9px] text-sm font-medium whitespace-nowrap tabular-nums", MENU_SURFACE, className)} {...props}>
      {title && <p className="mb-0.5 text-xs/5 text-(--ui-on-menu-muted)">{title}</p>}
      {rows.map(({ text, color, dim }) => (
        <p key={text} className="flex items-center gap-2">
          {color && <span className="size-2.5 shrink-0 rounded-[3px] ring-1 ring-(--ui-on-menu)" style={{ background: color }} />}
          <span className={cn("transition-opacity duration-150", dim && "opacity-50")}>{text}</span>
        </p>
      ))}
      <span
        className={cn(
          "absolute size-0",
          side === "top" && "top-[calc(100%+1px)] left-1/2",
          side === "bottom" && "-top-px left-1/2 rotate-180",
          side === "left" && "top-1/2 left-[calc(100%+1px)] -rotate-90",
          side === "right" && "top-1/2 -left-px rotate-90",
        )}
        style={side === "top" || side === "bottom" ? { marginLeft: shift } : { marginTop: shift }}
      >
        <Arrow className="absolute -left-2.5 max-w-none" />
      </span>
    </div>
  );
}

type Shown = { box: HTMLElement; x: number; y: number; title?: string; rows: (Row & { set?: number })[] };

/** Chart.js 传过来的内容里用到的几项 */
type Reading = {
  chart: { canvas: HTMLCanvasElement | null };
  tooltip: { opacity: number; caretX: number; caretY: number; title: string[]; body: { lines: string[] }[]; labelColors: { backgroundColor: unknown }[]; dataPoints: { datasetIndex: number }[] };
};

function createStore() {
  let shown: Shown | null = null;
  let over: number | undefined;
  const all = new Set<() => void>();
  const set = (next: Shown | null) => {
    if (!next && !shown) return;
    // 鼠标正指着其中一个系列的颜色时，其他行变淡
    const lit = next && next.rows.length > 1 && next.rows.some((r) => r.set === over);
    shown = next && { ...next, rows: next.rows.map((r) => ({ ...r, dim: !!lit && r.set !== over })) };
    all.forEach((f) => f());
  };
  return {
    /** 鼠标指着第几个系列的图形；没指着就是 undefined */
    point: (index: number | undefined) => {
      if (index === over) return;
      over = index;
      set(shown);
    },
    get: () => shown,
    subscribe: (f: () => void) => {
      all.add(f);
      return () => void all.delete(f);
    },
    /** 传给 Chart.js 的 tooltip.external：图表算好内容和位置，由页面来画 */
    external: ({ chart, tooltip: t }: Reading) => {
      const box = chart.canvas?.parentElement;
      if (!box || !t.opacity || !t.body?.length) return set(null);
      set({ box, x: t.caretX, y: t.caretY, title: t.title.join(" ") || undefined, rows: t.body.map((b, i) => ({ set: t.dataPoints[i]?.datasetIndex, text: b.lines.join(" "), color: String(t.labelColors[i]?.backgroundColor ?? "") })) });
    },
  };
}

/** 图表的悬停提示：把 external 交给 Chart.js，tip 放进图表外框里。一次列出几个系列的图再加上 follow 插件：鼠标指着哪个颜色，提示里其他颜色的字变淡 */
export function useChartTip() {
  const [store] = useState(createStore);
  // 提示框只在换一组数据时才重算，同一根柱子里上下移动要自己跟
  const [follow] = useState(() => ({
    id: "follow",
    afterEvent(chart: Pick<Chart, "getElementsAtEventForMode">, { event }: { event: ChartEvent }) {
      const out = event.type === "mouseout" || !event.native;
      store.point(out ? undefined : chart.getElementsAtEventForMode(event.native!, "nearest", { intersect: true }, false)[0]?.datasetIndex);
    },
  }));
  return [store.external, <ChartTip key="tip" store={store} />, follow] as const;
}

/** 离目标的距离：箭头 6 加空隙 2 */
const AWAY = 8;

function ChartTip({ store }: { store: ReturnType<typeof createStore> }) {
  const shown = useSyncExternalStore(store.subscribe, store.get, () => null);
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ side: Side; left: number; top: number; shift: number }>({ side: "right", left: 0, top: 0, shift: 0 });
  // 优先放右边，放不下放左边，两边都不够（手机）放上面，上面也不够放下面
  useLayoutEffect(() => {
    const el = ref.current;
    if (!shown || !el) return;
    const [w, h] = [el.offsetWidth, el.offsetHeight];
    const box = shown.box.getBoundingClientRect();
    const [x, y] = [box.left + shown.x, box.top + shown.y];
    const side: Side = x + AWAY + w <= window.innerWidth - 8 ? "right" : x - AWAY - w >= 8 ? "left" : y - AWAY - h >= 8 ? "top" : "bottom";
    const across = side === "right" || side === "left";
    // 沿边方向不出屏幕，箭头跟着错开，但不进圆角
    const [center, size, limit] = across ? [y, h, window.innerHeight] : [x, w, window.innerWidth];
    const start = Math.max(8, Math.min(limit - 8 - size, center - size / 2));
    const reach = Math.max(0, size / 2 - 20);
    const shift = Math.max(-reach, Math.min(reach, center - start - size / 2));
    const left = across ? (side === "right" ? shown.x + AWAY : shown.x - AWAY - w) : start - box.left;
    const top = across ? start - box.top : side === "top" ? shown.y - AWAY - h : shown.y + AWAY;
    setAt({ side, left: Math.round(left), top: Math.round(top), shift });
  }, [shown]);
  if (!shown) return null;
  return createPortal(
    <div ref={ref} aria-hidden="true" className="pointer-events-none absolute z-20" style={{ left: at.left, top: at.top }}>
      <TipPanel title={shown.title} rows={shown.rows} side={at.side} shift={at.shift} />
    </div>,
    shown.box,
  );
}
