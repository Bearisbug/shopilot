"use client";

import { useLayoutEffect, useRef } from "react";
import { getGlass, type GlassOptions } from "@/lib/glass/defaults";
import { canDrawGlass, drawGlass } from "@/lib/glass/glass-shader";
import { paintLayer } from "@/lib/glass/paint-layer";
import { getSpring } from "@/lib/ds-config";
import { type Spring, stepSpring } from "@/lib/spring";

/** 化成玻璃、变回底块的快慢 */
const SWELL = { omega: 16, zeta: 0.6 };

/**
 * 选中块的玻璃切换：放进选项容器（relative），选中的选项里放一个带 data-glass-block 的底块。
 * value 变了，底块化成一块玻璃，从旧选项滑到新选项，路过的字被折射，到位后变回原来的底块。
 * 移动期间容器带 data-glass，用来藏底块、还原文字颜色。减少动态效果或不支持 WebGL2 时直接换位。
 * options 只写要改的项，其余用全局默认；用法见 lib/glass/README.md
 */
export function GlassSlide({ value, options }: { value: string; options?: Partial<GlassOptions> }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const own = useRef(options);
  useLayoutEffect(() => {
    own.current = options;
  });
  const lens = useRef<Record<"x" | "y" | "w" | "h" | "clear", Spring>>(null);

  useLayoutEffect(() => {
    const canvas = ref.current;
    const host = canvas?.parentElement;
    const block = host?.querySelector<HTMLElement>("[data-glass-block]");
    const ctx = canvas?.getContext("2d");
    if (!canvas || !host || !block || !ctx) return;

    const area = host.getBoundingClientRect();
    const b = block.getBoundingClientRect();
    const goal = { x: b.left - area.left + b.width / 2, y: b.top - area.top + b.height / 2, w: b.width, h: b.height };
    const rest = () => {
      lens.current = { x: { x: goal.x, v: 0 }, y: { x: goal.y, v: 0 }, w: { x: goal.w, v: 0 }, h: { x: goal.h, v: 0 }, clear: { x: 0, v: 0 } };
      delete host.dataset.glass;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    };
    const s = lens.current;
    if (!s || window.matchMedia("(prefers-reduced-motion: reduce)").matches || !canDrawGlass()) return rest();

    const o = { ...getGlass(), ...own.current };
    const slide = getSpring();
    // 画布比容器四周各大一圈，放得下变大的玻璃
    const pad = Math.ceil(goal.h * o.growHeight);
    const scale = Math.min(window.devicePixelRatio || 1, 3);
    const region = { left: area.left - pad, top: area.top - pad, width: area.width + 2 * pad, height: area.height + 2 * pad };
    canvas.width = Math.round(region.width * scale);
    canvas.height = Math.round(region.height * scale);
    Object.assign(canvas.style, { left: `${-pad}px`, top: `${-pad}px`, width: `${region.width}px`, height: `${region.height}px` });

    // 玻璃下面的画面：整条导航，选项的字一律用选中色，所以字被玻璃盖到哪里就亮到哪里
    const page = document.createElement("canvas").getContext("2d");
    if (!page) return rest();
    page.canvas.width = canvas.width;
    page.canvas.height = canvas.height;
    const active = getComputedStyle(host).color;
    const paint = () => paintLayer(page, host.closest("[data-glass-layer]") ?? host, region, scale, { skip: "[data-glass-block], [data-glass-canvas], [inert]", textColor: (el) => (host.contains(el) ? active : undefined), ready: paint });
    paint();

    const [r, g, bl, a] = rgba(getComputedStyle(block).backgroundColor);
    const radius = parseFloat(getComputedStyle(block).borderTopLeftRadius);
    let last = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      const still = [stepSpring(s.x, goal.x, slide, dt), stepSpring(s.y, goal.y, slide, dt), stepSpring(s.w, goal.w, slide, dt), stepSpring(s.h, goal.h, slide, dt)].every(Boolean);
      const travelling = Math.hypot(s.x.x - goal.x, s.y.x - goal.y) > goal.w * 0.06;
      const flat = stepSpring(s.clear, travelling ? 1 : 0, SWELL, dt);
      if (still && flat && !travelling) return rest();
      const clear = Math.min(Math.max(s.clear.x, 0), 1);
      drawGlass(
        ctx,
        page.canvas,
        {
          x: s.x.x + pad,
          y: s.y.x + pad,
          width: s.w.x * (1 + o.growWidth * s.clear.x),
          height: s.h.x * (1 + o.growHeight * s.clear.x),
          radius: radius * (1 + o.growHeight * clear),
          clear,
          tint: [r, g, bl, a * (1 - 0.6 * clear)],
        },
        scale,
        o,
      );
      host.dataset.glass = "";
      frame = requestAnimationFrame(tick);
    };
    tick(last);
    return () => cancelAnimationFrame(frame);
  }, [value]);

  return <canvas ref={ref} data-glass-canvas aria-hidden="true" className="pointer-events-none absolute z-10 max-w-none" />;
}

/** 任意 CSS 颜色转成 0–1 的 RGBA */
function rgba(css: string): [number, number, number, number] {
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!ctx) return [1, 1, 1, 0];
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  return [r / 255, g / 255, b / 255, a / 255];
}
