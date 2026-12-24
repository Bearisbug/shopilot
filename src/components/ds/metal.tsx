"use client";

import { useEffect, useRef } from "react";
import { paintLayer } from "@/lib/glass/paint-layer";
import { METAL_DEFAULTS, type MetalOptions } from "@/lib/metal/defaults";
import { drawMetal, type MetalShape, readShape, releaseShape } from "@/lib/metal/metal-shader";
import { cn } from "@/lib/utils";

/** 四周多画一圈放投影，占短边的比例；按 0.2 一档取，拖参数时不用每一下都重读形状 */
const marginOf = (o: Partial<MetalOptions> | undefined) => {
  const { shadowLength, shadowBlur } = { ...METAL_DEFAULTS, ...o };
  return Math.ceil((shadowLength + shadowBlur) * 5) / 5;
};

/**
 * 把里面的内容按轮廓做成金属。SVG、图片、带底色的 div、文字都行，不透明的部分就是形状；内容变了自动重画。
 * 表面一直沿一个方向流动，隔几秒扫过一道光；看不见时停下，系统开了「减少动态效果」时是静止的。
 * 原来的内容只是看不见，读屏和点击照旧。画不了时（不支持 WebGL2、图片不许跨域读取）显示原样。用法见 lib/metal/README.md
 */
export function Metal({ options, className, children }: { options?: Partial<MetalOptions>; className?: string; children: React.ReactNode }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const content = useRef<HTMLSpanElement>(null);
  const shape = useRef<MetalShape>(null);
  const latest = useRef(options);
  const wake = useRef<() => void>(null);

  useEffect(() => {
    latest.current = options;
    wake.current?.();
  }, [options]);

  useEffect(() => {
    const el = content.current;
    const view = canvas.current;
    const target = view?.getContext("2d");
    if (!el || !view || !target) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let stale = true;
    let margin = 0;
    let visible = false;

    const read = () => {
      stale = false;
      releaseShape(shape.current);
      shape.current = null;
      const { offsetWidth: w, offsetHeight: h } = el;
      margin = marginOf(latest.current);
      const pad = Math.ceil(Math.min(w, h) * margin) + 2;
      const scale = Math.min(window.devicePixelRatio || 1, 3);
      view.style.inset = `${-pad}px`;
      view.style.width = `${w + pad * 2}px`;
      view.style.height = `${h + pad * 2}px`;
      view.width = Math.round((w + pad * 2) * scale);
      view.height = Math.round((h + pad * 2) * scale);
      const mask = document.createElement("canvas");
      mask.width = view.width;
      mask.height = view.height;
      const ctx = mask.getContext("2d", { willReadFrequently: true });
      if (!ctx || !w || !h) return;
      paintLayer(ctx, el, view.getBoundingClientRect(), scale, { ready: reread });
      try {
        shape.current = readShape(ctx);
      } catch {
        // 图片不许跨域读取，显示原样
      }
    };
    const draw = (now: number) => {
      frame = 0;
      if (stale || marginOf(latest.current) !== margin) read();
      const o = { ...METAL_DEFAULTS, ...latest.current };
      const moving = !still.matches && (o.flow > 0 || o.sweep > 0);
      const ok = !!shape.current && drawMetal(target, shape.current, o, moving ? now / 1000 : undefined);
      if (!ok) target.clearRect(0, 0, view.width, view.height);
      el.parentElement!.style.opacity = ok ? "0" : "";
      if (ok && moving && visible) start();
    };
    const start = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };
    const reread = () => {
      stale = true;
      start();
    };
    wake.current = start;
    const size = new ResizeObserver(reread);
    const change = new MutationObserver(reread);
    const seen = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible) start();
    });
    size.observe(el);
    change.observe(el, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class", "style", "src", "d", "viewBox"] });
    seen.observe(view);
    el.addEventListener("load", reread, true);
    still.addEventListener("change", start);
    document.fonts.ready.then(reread);
    return () => {
      cancelAnimationFrame(frame);
      wake.current = null;
      size.disconnect();
      change.disconnect();
      seen.disconnect();
      el.removeEventListener("load", reread, true);
      still.removeEventListener("change", start);
      releaseShape(shape.current);
      shape.current = null;
    };
  }, []);

  return (
    <span className={cn("relative inline-block", className)}>
      {/* 透明度写在外面这层：写在被观察的那层上会反复触发重画 */}
      <span className="block">
        <span ref={content} className="block">
          {children}
        </span>
      </span>
      <canvas ref={canvas} aria-hidden="true" className="pointer-events-none absolute max-w-none" />
    </span>
  );
}
