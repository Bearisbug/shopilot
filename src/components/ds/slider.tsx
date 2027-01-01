"use client";

import { useRef } from "react";
import { cn } from "@/lib/utils";
import { GLASS_CANVAS, type GlassThumbOptions, THUMB_SHADOW, useGlassThumb } from "./glass-thumb";
import { RollingNumber } from "./rolling-number";

/** 平时的白色滑块；按住时长宽都放大到 1.8 倍，化成玻璃 */
const THUMB = { width: 40, height: 20 };
const GROW = { x: 1.8, y: 1.8 };
/** 滑杆自己的玻璃，不跟「全局配置」走 */
const GLASS = { bevel: 0.8, refract: 0.27, magnify: 0.36, dispersion: 0.032, frost: 0.01, rim: 0.15, shadow: 0.06 };
/** 无级时滑块的快慢：点远处时看得见滑过去，拖起来紧贴着手 */
const CHASE = { omega: 38, zeta: 0.9 };
const STEPPED: GlassThumbOptions = { grow: GROW, glass: GLASS };
const SMOOTH: GlassThumbOptions = { grow: GROW, glass: GLASS, follow: CHASE };

/**
 * 滑块中心和进度头各在哪，p 是 0 到 1。中间一路两者重合，进度头总在滑块正中；只有起步和收尾，滑块停在槽的两端，进度头自己在滑块里走。
 * 无级：滑块先不动，进度走到它正中才一起走。断点：圆点要等距，所以滑块照走，进度头在头一档和末一档里补上那半个滑块
 */
const HALF = `${THUMB.width / 2}px`;
const FREE = { thumb: `clamp(${HALF}, var(--p) * 100%, 100% - ${HALF})`, fill: "calc(var(--p) * 100%)" };
const evenly = (p: number | string) => `calc(${HALF} + ${p} * (100% - ${THUMB.width}px))`;
const stopped = (gap: number) => ({
  thumb: evenly("var(--p)"),
  fill: `calc(${evenly("var(--p)")} - ${HALF} * max(0, 1 - var(--p) / ${gap}) + ${HALF} * max(0, 1 - (1 - var(--p)) / ${gap}))`,
});

/** 圆点的颜色跟着滑过去的进度变，不看目标值：进度盖过的是浅点，没盖到的是深点，滑块中间的淡掉 */
const dot = (stop: number, gap: number) => {
  const passed = `clamp(0%, (var(--p) - ${stop}) * 100000%, 100%)`;
  const away = `clamp(0%, (max(var(--p) - ${stop}, ${stop} - var(--p)) / ${gap} - 0.1) * 800%, 100%)`;
  const of = (color: string, amount: string) => `color-mix(in srgb, ${color} ${amount}, transparent)`;
  return `color-mix(in srgb, color-mix(in srgb, ${of("var(--primary-foreground)", "70%")} ${passed}, ${of("var(--foreground)", "30%")}) ${away}, transparent)`;
};

/** 滑杆：上面一行名字和当前值，下面是槽。槽高 10，走过的一段是主色；滑块平时是 40×20 的白色胶囊，按住时放大 1.8 倍化成玻璃，折射下面的槽，松手变回来。
 *  数字一位一位滚过去，小数位数按 step 定。抓住滑块拖是相对移动，点槽上别处滑过去。键盘和读屏用里面的原生 range。title 不写就显示 label，note 是下面一行灰字。
 *  两种形式：默认无级，滑块跟着手走；写 stops 是断点，槽上每一档一个圆点，滑块一档一档弹过去 */
export function Slider({ label, title, note, value, min, max, step = 1, stops = false, onValueChange, className }: { label: string; title?: React.ReactNode; note?: string; value: number; min: number; max: number; step?: number; stops?: boolean; onValueChange: (value: number) => void; className?: string }) {
  const p = (value - min) / (max - min);
  const { start, host, thumb, canvas, drive } = useGlassThumb<HTMLDivElement>(p, stops ? STEPPED : SMOOTH);
  const input = useRef<HTMLInputElement>(null);
  /** 按下的地方离进度头多远；没按着是 null */
  const grab = useRef<number>(null);
  /** 这次拖动报出去的最后一个值：甩得快时，松手会赶在重新渲染之前，那时的 value 还是旧的 */
  const sent = useRef(value);
  const decimals = String(step).split(".")[1]?.length ?? 0;
  const at = stops ? stopped(step / (max - min)) : FREE;
  // 断点的一头一尾各让出半个滑块，无级从槽的最左走到最右
  const inset = stops ? THUMB.width / 2 : 0;

  // 值按 step 取整，无级的滑块不取整：不然 0 到 100 每档跳 4px，慢慢拖就一顿一顿。松手再停到值的位置
  const move = (x: number, width: number) => {
    const raw = Math.min(Math.max((x - inset) / (width - 2 * inset), 0), 1);
    if (!stops) drive.current?.to(raw, true);
    const next = Math.min(max, +(min + Math.round((raw * (max - min)) / step) * step).toFixed(decimals));
    if (next === sent.current) return;
    sent.current = next;
    onValueChange(next);
  };
  const press = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !thumb.current) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    // 代码给的焦点会被浏览器当成键盘焦点，记下是指针来的，不出焦点圈；按键或移走后清掉
    e.currentTarget.dataset.pointer = "";
    input.current?.focus({ preventScroll: true });
    drive.current?.hold(true);
    sent.current = value;
    const box = e.currentTarget.getBoundingClientRect();
    const white = thumb.current.getBoundingClientRect();
    const x = e.clientX - box.left;
    const onThumb = e.clientX >= white.left && e.clientX <= white.right;
    grab.current = onThumb ? x - inset - p * (box.width - 2 * inset) : 0;
    if (!onThumb) move(x, box.width);
  };
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (grab.current === null) return;
    const box = e.currentTarget.getBoundingClientRect();
    move(e.clientX - box.left - grab.current, box.width);
  };
  const byKeyboard = () => delete host.current?.dataset.pointer;
  const release = () => {
    grab.current = null;
    drive.current?.hold(false);
    drive.current?.to((sent.current - min) / (max - min));
  };

  return (
    <div className={cn("w-full", className)}>
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="font-medium">{title ?? label}</span>
        <RollingNumber value={value} decimals={decimals} className="text-muted-foreground" />
      </div>
      <div
        ref={host}
        onPointerDown={press}
        onPointerMove={drag}
        onLostPointerCapture={release}
        className="group/slider relative mt-2 h-5 cursor-pointer touch-pan-y select-none"
        style={{ "--p": start } as React.CSSProperties}
      >
        <span className="absolute inset-x-0 top-1/2 h-2.5 -translate-y-1/2 rounded-full bg-(--ui-track)" />
        <span className="absolute top-1/2 left-0 h-2.5 -translate-y-1/2 rounded-full bg-primary" style={{ width: at.fill }} />
        {stops &&
          Array.from({ length: Math.round((max - min) / step) + 1 }, (_, i) => (i * step) / (max - min)).map((stop) => (
            <span
              key={stop}
              data-stop=""
              className="absolute top-1/2 size-1 -translate-1/2 rounded-full"
              style={{ left: evenly(stop), backgroundColor: dot(stop, step / (max - min)) }}
            />
          ))}
        <canvas ref={canvas} data-glass-canvas="" aria-hidden="true" className={GLASS_CANVAS} />
        <input
          ref={input}
          type="range"
          aria-label={label}
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onValueChange(e.target.valueAsNumber)}
          onKeyDown={byKeyboard}
          onBlur={byKeyboard}
          className="peer pointer-events-none absolute inset-0 m-0 size-full opacity-0"
        />
        <span ref={thumb} data-thumb="" className={cn("absolute top-0 h-5 w-10 -translate-x-1/2 rounded-full bg-white outline-offset-2 outline-ring group-data-glass/slider:opacity-0 peer-focus-visible:outline-2 group-data-pointer/slider:outline-none!", THUMB_SHADOW)} style={{ left: at.thumb }} />
      </div>
      {note && <p className="t-micro mt-2 text-muted-foreground">{note}</p>}
    </div>
  );
}
