"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { GlassOptions } from "@/lib/glass/defaults";
import { canDrawGlass, drawGlass } from "@/lib/glass/glass-shader";
import { paintLayer } from "@/lib/glass/paint-layer";
import { rgba } from "@/lib/gl";
import { type Spring, stepSpring } from "@/lib/spring";
import { cn } from "@/lib/utils";
import { RollingNumber } from "./rolling-number";

/** 平时的白色滑块；按住时长宽都放大到 GROW 倍，化成玻璃 */
const THUMB = { width: 40, height: 20 };
const GROW = 1.8;
/** 滑杆自己的玻璃，不跟「全局配置」走 */
const GLASS: Omit<GlassOptions, "growWidth" | "growHeight"> = { bevel: 0.8, refract: 0.27, magnify: 0.36, dispersion: 0.032, frost: 0.01, rim: 0.15, shadow: 0.06 };
/** 滑杆自己的弹簧：化成玻璃、变回白色，以及在断点之间跳 */
const SPRING = { omega: 13.5, zeta: 0.6 };
/** 无级时滑块的快慢：点远处时看得见滑过去，拖起来紧贴着手 */
const CHASE = { omega: 38, zeta: 0.9 };
const DRAG = { omega: 90, zeta: 0.9 };
/** 画布比滑杆四周各大一圈，放得下玻璃和它的投影 */
const PAD = 32;

/** 滑块的动画：位置写进外框的 --p（0 到 1），按住时把玻璃画到画布上，松手停稳后清空，露出白色滑块 */
function createDrive(host: HTMLElement, canvas: HTMLCanvasElement, start: number, follow: typeof CHASE) {
  const at: Spring = { x: start, v: 0 };
  const clear: Spring = { x: 0, v: 0 };
  const page = document.createElement("canvas").getContext("2d");
  const ctx = canvas.getContext("2d");
  let goal = start;
  let held = false;
  let dragging = false;
  let frame = 0;
  let last = 0;
  let behind = "";

  // 弹簧会冲过头，到两端就停住，不跑出槽
  const inside = () => Math.min(Math.max(at.x, 0), 1);
  const place = () => host.style.setProperty("--p", String(inside()));
  const draw = () => {
    if (!ctx || !page) return;
    const box = host.getBoundingClientRect();
    const scale = Math.min(window.devicePixelRatio || 1, 3);
    const region = { left: box.left - PAD, top: box.top - PAD, width: box.width + 2 * PAD, height: box.height + 2 * PAD };
    const [w, h] = [Math.round(region.width * scale), Math.round(region.height * scale)];
    for (const c of [canvas, page.canvas]) if (c.width !== w || c.height !== h) Object.assign(c, { width: w, height: h });
    paintLayer(page, host, region, scale, { skip: "[data-glass-canvas], [data-thumb], input" });
    // 槽以外是透明的，玻璃会折射成黑色，先垫上页面底色
    page.globalCompositeOperation = "destination-over";
    page.fillStyle = behind;
    page.fillRect(0, 0, region.width, region.height);
    page.globalCompositeOperation = "source-over";
    const amount = Math.min(Math.max(clear.x, 0), 1);
    const grow = 1 + (GROW - 1) * clear.x;
    const height = THUMB.height * grow;
    drawGlass(ctx, page.canvas, { x: PAD + THUMB.width / 2 + inside() * (box.width - THUMB.width), y: PAD + box.height / 2, width: THUMB.width * grow, height, radius: height / 2, clear: amount, tint: [1, 1, 1, 1 - 0.88 * amount] }, scale, GLASS);
  };
  const tick = (now: number) => {
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    const settled = [stepSpring(at, goal, dragging ? DRAG : follow, dt), stepSpring(clear, held ? 1 : 0, SPRING, dt)].every(Boolean);
    place();
    if (held || clear.x !== 0) {
      draw();
      host.dataset.glass = "";
    } else if ("glass" in host.dataset) {
      delete host.dataset.glass;
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }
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
        let el: Element | null = host;
        while (el && rgba(getComputedStyle(el).backgroundColor)[3] < 1) el = el.parentElement;
        behind = getComputedStyle(el ?? document.body).backgroundColor;
      }
      wake();
    },
    stop: () => cancelAnimationFrame(frame),
  };
}

const NATIVE =
  "[&::-webkit-slider-thumb]:h-5 [&::-webkit-slider-thumb]:w-10 [&::-webkit-slider-thumb]:appearance-none [&::-moz-range-thumb]:h-5 [&::-moz-range-thumb]:w-10 [&::-moz-range-thumb]:border-0";

/** 滑杆：上面一行名字和当前值，下面是槽。槽高 10，走过的一段是主色；滑块平时是 40×20 的白色胶囊，按住时放大 1.8 倍化成玻璃，折射下面的槽，松手变回来。
 *  数字一位一位滚过去，小数位数按 step 定。真正接收操作的是盖在上面的原生 range，键盘、读屏照常用。title 不写就显示 label，note 是下面一行灰字。
 *  两种形式：默认无级，滑块跟着手走；写 stops 是断点，槽上每一档一个圆点，滑块一档一档弹过去 */
export function Slider({ label, title, note, value, min, max, step = 1, stops = false, onValueChange, className }: { label: string; title?: React.ReactNode; note?: string; value: number; min: number; max: number; step?: number; stops?: boolean; onValueChange: (value: number) => void; className?: string }) {
  const p = (value - min) / (max - min);
  // 只在第一次渲染时写，之后由动画改
  const [start] = useState(p);
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drive = useRef<ReturnType<typeof createDrive>>(null);
  useLayoutEffect(() => {
    if (!host.current || !canvas.current) return;
    const d = createDrive(host.current, canvas.current, start, stops ? SPRING : CHASE);
    drive.current = d;
    return d.stop;
  }, [start, stops]);
  useEffect(() => drive.current?.to(p), [p]);
  const release = () => {
    drive.current?.hold(false);
    drive.current?.to(p);
  };
  // 值按 step 取整，滑块不取整：不然 0 到 100 每档跳 4px，慢慢拖就一顿一顿。松手再停到值的位置
  const drag = (e: React.PointerEvent<HTMLInputElement>) => {
    if (stops || !e.buttons) return;
    const box = e.currentTarget.getBoundingClientRect();
    drive.current?.to(Math.min(Math.max((e.clientX - box.left - THUMB.width / 2) / (box.width - THUMB.width), 0), 1), true);
  };

  return (
    <div className={cn("w-full", className)}>
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="font-medium">{title ?? label}</span>
        <RollingNumber value={value} decimals={String(step).split(".")[1]?.length ?? 0} className="text-muted-foreground" />
      </div>
      <div ref={host} className="group/slider relative mt-2 h-5" style={{ "--p": start } as React.CSSProperties}>
        <span className="absolute inset-x-0 top-1/2 h-2.5 -translate-y-1/2 rounded-full bg-(--ui-track)" />
        <span className="absolute top-1/2 left-0 h-2.5 w-[calc(var(--p)*100%)] -translate-y-1/2 rounded-full bg-primary" />
        {stops &&
          Array.from({ length: Math.round((max - min) / step) + 1 }, (_, i) => (i * step) / (max - min)).map((at) => (
            <span
              key={at}
              data-stop=""
              className={cn("absolute top-1/2 size-1 -translate-1/2 rounded-full", at <= p ? "bg-primary-foreground/70" : "bg-foreground/30")}
              style={{ left: `calc(1.25rem + ${at} * (100% - 2.5rem))` }}
            />
          ))}
        <canvas ref={canvas} data-glass-canvas="" aria-hidden="true" className="pointer-events-none absolute -inset-8 z-10 size-[calc(100%+4rem)] max-w-none" />
        <input
          type="range"
          aria-label={label}
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onValueChange(e.target.valueAsNumber)}
          onPointerDown={() => drive.current?.hold(true)}
          onPointerMove={drag}
          onPointerUp={release}
          onPointerCancel={release}
          onLostPointerCapture={release}
          onBlur={release}
          className={cn("peer absolute inset-0 z-20 m-0 size-full cursor-pointer touch-pan-y appearance-none opacity-0", NATIVE)}
        />
        <span data-thumb="" className="absolute top-0 left-[calc(var(--p)*(100%-2.5rem))] h-5 w-10 rounded-full bg-white shadow-[0_0_0_0.5px_rgb(0_0_0/0.06),0_1px_4px_rgb(0_0_0/0.12)] outline-offset-2 outline-ring group-data-glass/slider:opacity-0 peer-focus-visible:outline-2" />
      </div>
      {note && <p className="t-micro mt-2 text-muted-foreground">{note}</p>}
    </div>
  );
}
