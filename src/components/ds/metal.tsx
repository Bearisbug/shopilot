"use client";

import { useEffect, useRef } from "react";
import { paintLayer } from "@/lib/glass/paint-layer";
import type { MetalOptions } from "@/lib/metal/defaults";
import { drawMetal, type MetalShape, readShape } from "@/lib/metal/metal-shader";
import { cn } from "@/lib/utils";

/** 四周多画一圈，放侧壁；按短边的比例算 */
const MARGIN = 0.25;

/**
 * 把里面的内容按轮廓做成金属。SVG、图片、带底色的 div、文字都行，不透明的部分就是形状；内容变了自动重画。
 * 原来的内容只是看不见，读屏和点击照旧。画不了时（不支持 WebGL2、图片不许跨域读取）显示原样。用法见 lib/metal/README.md
 */
export function Metal({ options, className, children }: { options?: Partial<MetalOptions>; className?: string; children: React.ReactNode }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const content = useRef<HTMLSpanElement>(null);
  const shape = useRef<MetalShape>(null);
  const latest = useRef(options);

  const render = useRef(() => {
    const ctx = canvas.current?.getContext("2d");
    const el = content.current;
    if (!ctx || !el) return;
    const ok = !!shape.current && drawMetal(ctx, shape.current, latest.current);
    if (!ok) ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    el.parentElement!.style.opacity = ok ? "0" : "";
  });

  useEffect(() => {
    latest.current = options;
    const frame = requestAnimationFrame(render.current);
    return () => cancelAnimationFrame(frame);
  }, [options]);

  useEffect(() => {
    const el = content.current;
    const view = canvas.current;
    if (!el || !view) return;
    let frame = 0;
    const read = () => {
      const { offsetWidth: w, offsetHeight: h } = el;
      const pad = Math.ceil(Math.min(w, h) * MARGIN) + 2;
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
      paintLayer(ctx, el, view.getBoundingClientRect(), scale, { ready: queue });
      try {
        shape.current = readShape(ctx);
      } catch {
        shape.current = null; // 图片不许跨域读取
      }
      render.current();
    };
    const queue = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(read);
    };
    const size = new ResizeObserver(queue);
    const change = new MutationObserver(queue);
    size.observe(el);
    change.observe(el, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class", "style", "src", "d", "viewBox"] });
    el.addEventListener("load", queue, true);
    document.fonts.ready.then(queue);
    return () => {
      cancelAnimationFrame(frame);
      size.disconnect();
      change.disconnect();
      el.removeEventListener("load", queue, true);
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
