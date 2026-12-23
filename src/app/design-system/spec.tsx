"use client";

import { useEffect, useRef, useState } from "react";
import { useDark } from "@/lib/ds-theme";

/* 规格文字都在浏览器里从实际渲染的元素上量出来，组件改了这里跟着变，不会和代码对不上 */

export type SpecKey = "size" | "height" | "radius" | "pad" | "padX" | "font" | "icon" | "gap" | "border";

const WEIGHT: Record<string, string> = { "400": "常规", "500": "中粗", "600": "粗", "700": "粗" };
const px = (v: string) => Math.round(parseFloat(v) * 10) / 10;

function describe(el: HTMLElement, keys: SpecKey[]): string {
  const s = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  const parts: string[] = [];
  for (const k of keys) {
    if (k === "size") parts.push(`${Math.round(r.width)}×${Math.round(r.height)}`);
    if (k === "height") parts.push(`高 ${Math.round(r.height)}`);
    if (k === "radius") parts.push(px(s.borderTopLeftRadius) >= Math.min(r.width, r.height) / 2 ? "全圆" : `圆角 ${px(s.borderTopLeftRadius)}`);
    if (k === "pad") parts.push(`内边距 ${[s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].map(px).join(" ")}`);
    if (k === "padX") parts.push(`左右 ${px(s.paddingLeft)}`);
    if (k === "font") parts.push(`字 ${px(s.fontSize)}/${px(s.lineHeight)} ${WEIGHT[s.fontWeight] ?? s.fontWeight}`);
    if (k === "gap") parts.push(`间距 ${px(s.columnGap)}`);
    if (k === "border") parts.push(px(s.borderTopWidth) ? `描边 ${px(s.borderTopWidth)}` : "无描边");
    if (k === "icon") {
      const svg = el.querySelector("svg");
      if (svg) parts.push(`图标 ${Math.round(svg.getBoundingClientRect().width)}`);
    }
  }
  return parts.join(" · ");
}

/** 量第一个样例：默认是第一个 data-sample 的第一个子元素，pick 可以指定样例里更具体的元素（如页签条里的第一个页签） */
export function useSpec<T extends HTMLElement = HTMLDivElement>(keys: SpecKey[], pick = "[data-sample] > *") {
  const ref = useRef<T>(null);
  const [text, setText] = useState("");
  const key = keys.join();
  useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>(pick);
    if (!el || !key) return;
    const measure = () => setText(describe(el, key.split(",") as SpecKey[]));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    document.fonts.ready.then(measure);
    return () => ro.disconnect();
  }, [key, pick]);
  return { ref, text };
}

/** 色值：从 .ds 上读变量的计算值 */
export function TokenValue({ token }: { token: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [value, setValue] = useState("");
  const dark = useDark();
  useEffect(() => {
    if (ref.current) setValue(getComputedStyle(ref.current).getPropertyValue(token).trim());
  }, [token, dark]);
  return (
    <span ref={ref} className="tabular-nums">
      {value || "…"}
    </span>
  );
}
