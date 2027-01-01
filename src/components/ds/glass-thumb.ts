"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { getGlass, type GlassOptions } from "@/lib/glass/defaults";
import { canDrawGlass, drawGlass } from "@/lib/glass/glass-shader";
import { paintLayer } from "@/lib/glass/paint-layer";
import { rgba } from "@/lib/gl";
import { type Spring, stepSpring } from "@/lib/spring";

/* 滑杆、分段选择、开关共用的滑块：平时是白色胶囊，按住时放大、化成玻璃，折射下面的画面，松手变回来 */

/** 自己的弹簧：化成玻璃、变回白色，以及一档一档跳 */
const SPRING = { omega: 13.5, zeta: 0.6 };
/** 拖起来紧贴着手 */
const DRAG = { omega: 90, zeta: 0.9 };
/** 画布比控件四周各大一圈，放得下玻璃和它的投影；和 GLASS_CANVAS 的 -inset-8 是同一个数 */
const PAD = 32;
export const GLASS_CANVAS = "pointer-events-none absolute -inset-8 z-10 size-[calc(100%+4rem)] max-w-none";
/** 白色滑块的投影：一圈 0.5 的淡边，加往下 1、糊 4 的影子；dropShadow 在画布上画同一份 */
export const THUMB_SHADOW = "shadow-[0_0_0_0.5px_rgb(0_0_0/0.06),0_1px_4px_rgb(0_0_0/0.12)]";

export type GlassThumbOptions = {
  /** 化成玻璃时，宽、高各放大到几倍；不写用「全局配置」的变宽、变高 */
  grow?: { x: number; y: number };
  /** 自己的玻璃参数；不写就是 DS 的默认玻璃，跟着「全局配置」走 */
  glass?: Partial<GlassOptions>;
  /** 值变了以后滑过去的快慢，默认 SPRING */
  follow?: typeof SPRING;
  /** 点一下换位置时，路上也是玻璃，到了再变回来 */
  travel?: boolean;
  /** 滑块垫在字下面：白底随着化开变淡，字始终看得见。不写时滑块盖在最上面 */
  under?: boolean;
};

/** 在已经画好的玻璃后面垫上白色滑块的投影，strength 从 0 到 1 */
function dropShadow(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, scale: number, strength: number) {
  const pill = (spread: number) => {
    ctx.beginPath();
    ctx.roundRect((x - width / 2 - spread) * scale, (y - height / 2 - spread) * scale, (width + 2 * spread) * scale, (height + 2 * spread) * scale, (height / 2 + spread) * scale);
    ctx.fill();
  };
  ctx.save();
  ctx.globalCompositeOperation = "destination-over";
  ctx.fillStyle = `rgb(0 0 0 / ${0.06 * strength})`;
  pill(0.5);
  // 只要影子：图形本身画到画布外面，影子用偏移挪回来
  const away = ctx.canvas.width * 2;
  ctx.shadowColor = `rgb(0 0 0 / ${0.12 * strength})`;
  ctx.shadowBlur = 4 * scale;
  ctx.shadowOffsetX = away;
  ctx.shadowOffsetY = scale;
  ctx.fillStyle = "#000";
  ctx.translate(-away, 0);
  pill(0);
  ctx.restore();
}

/** 滑杆和开关的玻璃：长宽都放大到 1.8 倍，参数是自己的一套，不跟「全局配置」走 */
export const SLIDER_GLASS: GlassThumbOptions = { grow: { x: 1.8, y: 1.8 }, glass: { bevel: 0.8, refract: 0.27, magnify: 0.36, dispersion: 0.032, frost: 0.01, rim: 0.15, shadow: 0.06 } };

/** 滑块的动画：位置写进外框的 --p（0 到 1），按住时把玻璃画到画布上，松手停稳后清空，露出白色滑块 */
function createDrive(host: HTMLElement, thumb: HTMLElement, canvas: HTMLCanvasElement, start: number, { grow, glass, follow = SPRING, travel, under }: GlassThumbOptions) {
  const at: Spring = { x: start, v: 0 };
  const clear: Spring = { x: 0, v: 0 };
  let page: CanvasRenderingContext2D | null = null;
  let goal = start;
  let held = false;
  let riding = false;
  let dragging = false;
  let frame = 0;
  let last = 0;
  let behind = "";

  const place = () => host.style.setProperty("--p", String(at.x));
  const draw = () => {
    const ctx = canvas.getContext("2d");
    page ??= document.createElement("canvas").getContext("2d");
    if (!ctx || !page) return;
    const box = host.getBoundingClientRect();
    const white = thumb.getBoundingClientRect();
    const scale = Math.min(window.devicePixelRatio || 1, 3);
    const region = { left: box.left - PAD, top: box.top - PAD, width: box.width + 2 * PAD, height: box.height + 2 * PAD };
    const [w, h] = [Math.round(region.width * scale), Math.round(region.height * scale)];
    for (const c of [canvas, page.canvas]) if (c.width !== w || c.height !== h) Object.assign(c, { width: w, height: h });
    const amount = Math.min(Math.max(clear.x, 0), 1);
    if (under) thumb.style.backgroundColor = `color-mix(in srgb, var(--ui-segment) ${100 * (1 - amount)}%, transparent)`;
    paintLayer(page, host, region, scale, { skip: under ? "[data-glass-canvas]" : "[data-glass-canvas], [data-thumb], input" });
    // 槽以外是透明的，玻璃会折射成黑色，先垫上页面底色
    page.globalCompositeOperation = "destination-over";
    page.fillStyle = behind;
    page.fillRect(0, 0, region.width, region.height);
    page.globalCompositeOperation = "source-over";
    // 放大可以冲过头，收回不行：比白色滑块小一点，两端就露出槽
    const swell = Math.max(clear.x, 0);
    const [r, g, b] = under ? [1, 1, 1] : rgba(getComputedStyle(thumb).backgroundColor);
    const o = { ...getGlass(), ...glass };
    const height = white.height * (1 + (grow ? grow.y - 1 : o.growHeight) * swell);
    const width = white.width * (1 + (grow ? grow.x - 1 : o.growWidth) * swell);
    const [x, y] = [PAD + white.left - box.left + white.width / 2, PAD + box.height / 2];
    drawGlass(ctx, page.canvas, { x, y, width, height, radius: height / 2, clear: amount, tint: [r, g, b, under ? 0.12 * amount : 1 - 0.88 * amount] }, scale, o);
    // 玻璃一开始变回白色，白滑块的投影就跟着渐渐显出来，停稳换成真滑块时正好接上
    dropShadow(ctx, x, y, width, height, scale, 1 - amount);
  };
  const tick = (now: number) => {
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    const there = stepSpring(at, goal, dragging ? DRAG : follow, dt);
    const settled = stepSpring(clear, held || (riding && Math.abs(at.x - goal) > 0.04) ? 1 : 0, SPRING, dt) && there;
    // 撞到两端就停，不弹回来：弹回来会离开边缘，露出后面的槽
    if (at.x < 0 || at.x > 1) Object.assign(at, { x: at.x < 0 ? 0 : 1, v: 0 });
    place();
    if (held || clear.x !== 0) {
      draw();
      host.dataset.glass = "";
    } else if ("glass" in host.dataset) {
      delete host.dataset.glass;
      // 只撤 under 时自己写的那一笔；开关的底色就写在 style 里，清掉滑块就没了
      if (under) thumb.style.backgroundColor = "";
      canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    }
    if (settled && !held) riding = false;
    frame = settled ? 0 : requestAnimationFrame(tick);
  };
  const wake = () => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      at.x = goal;
      return place();
    }
    if (frame) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  };
  return {
    /** 去某个位置；drag 是手正拖着，位置直接来自指针，这期间值的变化不改位置 */
    to(next: number, drag = false) {
      if (next === goal || (dragging && !drag)) return;
      dragging = drag;
      goal = next;
      wake();
    },
    hold(on: boolean) {
      dragging = false;
      if (on === held || (on && !canDrawGlass())) return;
      held = on;
      if (on) {
        riding = !!travel;
        let el: Element | null = host;
        while (el && rgba(getComputedStyle(el).backgroundColor)[3] < 1) el = el.parentElement;
        behind = getComputedStyle(el ?? document.body).backgroundColor;
      }
      wake();
    },
    stop: () => cancelAnimationFrame(frame),
  };
}

/** 把滑块接到控件上：外框、滑块、画布各接一个 ref，外框的 style 里写 --p: start。options 写成组件外的常量 */
export function useGlassThumb<H extends HTMLElement>(p: number, options: GlassThumbOptions) {
  // 只在第一次渲染时写，之后由动画改
  const [start] = useState(p);
  const host = useRef<H>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drive = useRef<ReturnType<typeof createDrive>>(null);
  useLayoutEffect(() => {
    if (!host.current || !thumb.current || !canvas.current) return;
    const d = createDrive(host.current, thumb.current, canvas.current, start, options);
    drive.current = d;
    return d.stop;
  }, [start, options]);
  useEffect(() => drive.current?.to(p), [p]);
  return { start, host, thumb, canvas, drive };
}
