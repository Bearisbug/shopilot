"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { getGlass, GLASS_DEFAULTS, type GlassOptions, subscribeGlass } from "@/lib/glass/defaults";
import { drawGlass, type GlassLens } from "@/lib/glass/glass-shader";
import { paintLayer } from "@/lib/glass/paint-layer";

type Lens = Pick<GlassLens, "x" | "y" | "width" | "height" | "radius"> & Partial<Pick<GlassLens, "clear" | "tint">>;

/** 盖在父元素（relative）上的一块玻璃。默认折射父元素的内容，下层是图片、视频或 canvas 时用 source 传；用法见 lib/glass/README.md */
export function GlassLayer({ lens, source, options }: { lens: Lens; source?: TexImageSource; options?: Partial<GlassOptions> }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const page = useRef<TexImageSource>(null);
  const defaults = useSyncExternalStore(subscribeGlass, getGlass, () => GLASS_DEFAULTS);
  const draw = useRef<() => void>(null);

  useEffect(() => {
    draw.current = () => {
      const ctx = ref.current?.getContext("2d");
      if (!ctx || !page.current || !ctx.canvas.width) return;
      drawGlass(ctx, page.current, { clear: 1, tint: [1, 1, 1, 0.08], ...lens }, ctx.canvas.width / ctx.canvas.offsetWidth, { ...defaults, ...options });
    };
    draw.current();
  }, [lens, options, defaults]);

  // 下层画面：尺寸变了或图标、字体加载完重画
  useEffect(() => {
    const canvas = ref.current;
    const host = canvas?.parentElement;
    if (!canvas || !host) return;
    const paint = () => {
      const area = canvas.getBoundingClientRect();
      const scale = Math.min(window.devicePixelRatio || 1, 3);
      canvas.width = Math.round(area.width * scale);
      canvas.height = Math.round(area.height * scale);
      if (source) page.current = source;
      else {
        const ctx = document.createElement("canvas").getContext("2d");
        if (!ctx) return;
        ctx.canvas.width = canvas.width;
        ctx.canvas.height = canvas.height;
        paintLayer(ctx, host, area, scale, { skip: "[data-glass-canvas]", ready: paint });
        page.current = ctx.canvas;
      }
      draw.current?.();
    };
    const ro = new ResizeObserver(paint);
    ro.observe(canvas);
    document.fonts.ready.then(paint);
    return () => ro.disconnect();
  }, [source]);

  return <canvas ref={ref} data-glass-canvas aria-hidden="true" className="pointer-events-none absolute inset-0 size-full" />;
}
