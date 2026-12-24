"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { getSpring } from "@/lib/ds-config";
import { useDark } from "@/lib/ds-theme";
import { rgba } from "@/lib/gl";
import { LIQUID_DEFAULTS, type LiquidOptions } from "@/lib/liquid/defaults";
import { type Box, drawLiquid } from "@/lib/liquid/liquid-shader";
import { type Spring, stepSpring } from "@/lib/spring";
import { cn } from "@/lib/utils";

export type LiquidBlob = Box & { id: string; children?: React.ReactNode };

const KEYS = ["x", "y", "width", "height", "radius"] as const;
type Moving = { now: Record<(typeof KEYS)[number], Spring>; to: Box; leaving: boolean };

const centre = (b: Box): Box => ({ x: b.x + b.width / 2, y: b.y + b.height / 2, width: 0, height: 0, radius: 0 });
const at = (m: Moving): Box => ({ x: m.now.x.x, y: m.now.y.x, width: Math.max(m.now.width.x, 0), height: Math.max(m.now.height.x, 0), radius: m.now.radius.x });

/**
 * 几块圆角矩形融成一块的容器。第一块是主体，其余是副块：改 blobs 里的位置和大小，形状用全局弹簧流过去；多出来的一块从主体里长出来，去掉的缩回主体。
 * 坐标相对容器，大小用 className 给；fill 是整块的底色。内容跟着各自的块走。用法见 lib/liquid/README.md
 */
export function Liquid({ blobs, options, fill = "var(--card)", className }: { blobs: readonly LiquidBlob[]; options?: Partial<LiquidOptions>; fill?: string; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const items = useRef(new Map<string, HTMLDivElement>());
  const moving = useRef(new Map<string, Moving>());
  const latest = useRef({ ...LIQUID_DEFAULTS, ...options });
  const wake = useRef<() => void>(null);
  const dark = useDark();

  useLayoutEffect(() => {
    const all = moving.current;
    const first = all.size === 0;
    const main = blobs[0];
    for (const b of blobs) {
      const known = all.get(b.id);
      if (known) Object.assign(known, { to: b, leaving: false });
      else {
        const body = main && all.get(main.id);
        const from = first ? b : centre(body ? at(body) : b);
        all.set(b.id, { now: Object.fromEntries(KEYS.map((k) => [k, { x: from[k], v: 0 }])) as Moving["now"], to: b, leaving: false });
      }
    }
    for (const [id, m] of all) if (main && !blobs.some((b) => b.id === id)) Object.assign(m, { to: centre(main), leaving: true });
    wake.current?.();
  }, [blobs]);

  useEffect(() => {
    latest.current = { ...LIQUID_DEFAULTS, ...options };
    wake.current?.();
  }, [options, fill, dark]);

  useEffect(() => {
    const view = canvas.current;
    const ctx = view?.getContext("2d");
    if (!view || !ctx) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let last = 0;
    let time = 0;
    let visible = false;

    const draw = (now: number) => {
      // 后台切回来时一帧很长，按 50 毫秒封顶
      const dt = last ? Math.min((now - last) / 1000, 0.05) : 0;
      last = now;
      time += dt;
      const o = latest.current;
      const drifting = o.drift > 0 && !still.matches && moving.current.size > 1;
      let settled = true;
      let index = 0;
      let main: Box | undefined;
      const boxes: Box[] = [];
      for (const [id, m] of moving.current) {
        let done = true;
        for (const k of KEYS) {
          if (still.matches) m.now[k] = { x: m.to[k], v: 0 };
          else if (!stepSpring(m.now[k], m.to[k], getSpring(), dt)) done = false;
        }
        settled &&= done;
        if (m.leaving && done) {
          moving.current.delete(id);
          continue;
        }
        const b = at(m);
        if (!main) main = b;
        else if (drifting && !m.leaving) {
          // 浮动：沿着离开主体的方向一进一出，横向再晃一点点
          const [dx, dy] = [b.x + b.width / 2 - main.x - main.width / 2, b.y + b.height / 2 - main.y - main.height / 2];
          const far = Math.hypot(dx, dy) || 1;
          const phase = (time / o.period) * Math.PI * 2 + index;
          const [along, across] = [Math.sin(phase) * o.drift, Math.sin(phase * 0.5) * o.drift * 0.4];
          b.x += (dx * along - dy * across) / far;
          b.y += (dy * along + dx * across) / far;
        }
        index++;
        boxes.push(b);
        const el = items.current.get(id);
        if (el) {
          el.style.transform = `translate(${b.x}px, ${b.y}px)`;
          el.style.width = `${b.width}px`;
          el.style.height = `${b.height}px`;
        }
      }
      drawLiquid(ctx, boxes, rgba(getComputedStyle(view).color), view.width / Math.max(view.offsetWidth, 1), o);
      frame = visible && (!settled || drifting) ? requestAnimationFrame(draw) : 0;
      if (!frame) last = 0;
    };
    const start = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };
    wake.current = start;
    const size = new ResizeObserver(() => {
      const scale = Math.min(window.devicePixelRatio || 1, 3);
      view.width = Math.round(view.offsetWidth * scale);
      view.height = Math.round(view.offsetHeight * scale);
      start();
    });
    // 看不见就停
    const seen = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible) start();
    });
    size.observe(view);
    seen.observe(view);
    still.addEventListener("change", start);
    return () => {
      cancelAnimationFrame(frame);
      wake.current = null;
      size.disconnect();
      seen.disconnect();
      still.removeEventListener("change", start);
    };
  }, []);

  return (
    <div className={cn("relative", className)}>
      <canvas ref={canvas} aria-hidden="true" style={{ color: fill }} className="pointer-events-none absolute inset-0 size-full" />
      {blobs.map((b) => (
        <div
          key={b.id}
          ref={(el) => {
            if (el) items.current.set(b.id, el);
            return () => void items.current.delete(b.id);
          }}
          className="absolute top-0 left-0 animate-in overflow-hidden fade-in"
        >
          {b.children}
        </div>
      ))}
    </div>
  );
}
