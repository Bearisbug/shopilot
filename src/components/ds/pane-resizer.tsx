"use client";

import { cn } from "@/lib/utils";

/**
 * 分栏线：压在两栏交界的 1px 线上，鼠标移上变粗变蓝，按住拖动调宽，双击恢复默认；键盘左右键每次 16px。
 * 层级要高过栏里的输入区和浮层（z-20），否则线会被盖掉半边。
 * 直接放在 relative 的 grid 容器里，用 col-start-* 指定右侧那一栏。调的是哪一栏由 grow 说明：right = 往右拖变宽。
 */
export function PaneResizer({ label, grow, measure, onResize, onReset, className }: { label: string; grow: "left" | "right"; measure: (grid: HTMLElement) => { width: number; min: number; max: number }; onResize: (width: number, grid: HTMLElement) => void; onReset: () => void; className?: string }) {
  const sign = grow === "right" ? 1 : -1;
  const resize = (bar: HTMLElement, width: number, { min, max }: { min: number; max: number }) => onResize(Math.round(Math.max(Math.min(width, max), min)), bar.parentElement!);
  return (
    <div
      role="separator"
      aria-label={label}
      aria-orientation="vertical"
      tabIndex={0}
      onDoubleClick={onReset}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const bar = e.currentTarget;
        const start = measure(bar.parentElement!);
        const from = e.clientX;
        bar.setPointerCapture(e.pointerId);
        bar.dataset.dragging = "";
        const move = (m: PointerEvent) => resize(bar, start.width + sign * (m.clientX - from), start);
        bar.addEventListener("pointermove", move);
        bar.addEventListener(
          "lostpointercapture",
          () => {
            bar.removeEventListener("pointermove", move);
            delete bar.dataset.dragging;
          },
          { once: true },
        );
      }}
      onKeyDown={(e) => {
        const step = { ArrowLeft: -16, ArrowRight: 16 }[e.key];
        if (!step) return;
        e.preventDefault();
        const now = measure(e.currentTarget.parentElement!);
        resize(e.currentTarget, now.width + sign * step, now);
      }}
      className={cn(
        "absolute inset-y-0 left-0 z-30 w-2.5 -translate-x-[calc(50%+0.5px)] cursor-col-resize touch-none outline-none",
        "after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:bg-primary after:opacity-0 after:transition-opacity after:duration-150 hover:after:opacity-100 focus-visible:after:opacity-100 data-dragging:after:opacity-100",
        className,
      )}
    />
  );
}
