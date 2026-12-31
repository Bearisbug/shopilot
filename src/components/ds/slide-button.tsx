"use client";

import { useEffect, useRef, useState } from "react";
import { getSpring } from "@/lib/ds-config";
import { type Spring, stepSpring } from "@/lib/spring";
import { cn } from "@/lib/utils";
import { Ms, type MsName } from "./icons";

/** 图标左右各留 20，图标本身 20：能滑的距离是整条宽度减去这 60 */
const RESERVED = 60;
/** 滑过九成就算到头 */
const ENOUGH = 0.9;
/** 只点不滑时图标往前跳一小下，提示要滑 */
const HOP = 320;
/** 按住不动这么久后图标自己往右滑，再过 HOLD_MS 滑到头发出 */
const HOLD_DELAY = 180;
const HOLD_MS = 820;
/** 手指按着难免抖，挪过这么多才算在拖 */
const SLOP = 4;
const DONE_MS = 1400;

/** 滑动确认：高 44 的全圆角胶囊，把左边的图标滑到右头才执行，防止误点。平时描边，指到、按住时变主色底，字上有一道光从左扫到右；
 *  没滑到头松手就弹回来。按住不动约 1 秒，图标自己滑到头，也会执行。键盘和读屏按回车直接执行。做完显示 done 一会儿再复原 */
export function SlideButton({ icon = "send", done, disabled, onComplete, className, children }: { icon?: MsName; done: string; disabled?: boolean; onComplete: () => void; className?: string; children: React.ReactNode }) {
  const host = useRef<HTMLButtonElement>(null);
  const [phase, setPhase] = useState<"idle" | "held" | "done">("idle");
  const at = useRef<Spring>({ x: 0, v: 0 });
  const frame = useRef(0);
  /** 按下时指针减图标的位置；没按着是 null */
  const grab = useRef<number>(null);
  /** 按下的位置；开始拖了就是 null */
  const still = useRef<number>(null);

  const place = (x: number) => {
    at.current.x = x;
    host.current?.style.setProperty("--x", `${x}px`);
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  useEffect(() => {
    if (phase !== "done") return;
    const t = setTimeout(() => {
      place(0);
      setPhase("idle");
    }, DONE_MS);
    return () => clearTimeout(t);
  }, [phase]);

  const back = (v: number) => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return place(0);
    at.current.v = v;
    let last = performance.now();
    const tick = (now: number) => {
      const still = stepSpring(at.current, 0, getSpring(), Math.min((now - last) / 1000, 0.05));
      last = now;
      // 回到起点就停，不往左弹出胶囊
      const home = still || (at.current.x <= 0 && at.current.v <= 0);
      place(home ? 0 : at.current.x);
      if (!home) frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  };
  const complete = () => {
    setPhase("done");
    onComplete();
  };
  const travel = () => (host.current?.offsetWidth ?? 0) - RESERVED;

  const press = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || phase === "done") return;
    cancelAnimationFrame(frame.current);
    e.currentTarget.setPointerCapture(e.pointerId);
    grab.current = e.clientX - at.current.x;
    still.current = e.clientX;
    setPhase("held");
    hold();
  };
  const hold = () => {
    const from = at.current.x;
    const start = performance.now() + HOLD_DELAY;
    const tick = (now: number) => {
      const p = Math.min(Math.max((now - start) / HOLD_MS, 0), 1);
      // 慢起慢停，像手在滑
      place(from + (travel() - from) * p * p * (3 - 2 * p));
      if (p < 1) return void (frame.current = requestAnimationFrame(tick));
      grab.current = null;
      complete();
    };
    frame.current = requestAnimationFrame(tick);
  };
  const drag = (e: React.PointerEvent) => {
    if (grab.current === null) return;
    if (still.current !== null) {
      if (Math.abs(e.clientX - still.current) < SLOP) return;
      // 改成手拖：从图标现在的位置接着走
      cancelAnimationFrame(frame.current);
      still.current = null;
      grab.current = e.clientX - at.current.x;
    }
    place(Math.min(Math.max(e.clientX - grab.current, 0), travel()));
  };
  const release = (cancelled: boolean) => {
    if (grab.current === null) return;
    grab.current = null;
    cancelAnimationFrame(frame.current);
    if (!cancelled && at.current.x >= travel() * ENOUGH) return complete();
    setPhase("idle");
    back(at.current.x < 2 ? HOP : 0);
  };

  return (
    <button
      ref={host}
      type="button"
      disabled={disabled}
      data-phase={phase}
      onPointerDown={press}
      onPointerMove={drag}
      onPointerUp={() => release(false)}
      onPointerCancel={() => release(true)}
      // 触屏长按会弹系统菜单，打断按住
      onContextMenu={(e) => grab.current !== null && e.preventDefault()}
      // 指针点出来的 click 不算，只认键盘和读屏的
      onClick={(e) => e.detail === 0 && phase !== "done" && complete()}
      className={cn(
        "ds-slide focus-ring relative flex h-11 w-full cursor-grab touch-pan-y items-center gap-1.5 overflow-hidden rounded-full border border-foreground/10 px-[19px] text-base font-medium transition-colors select-none active:cursor-grabbing disabled:pointer-events-none disabled:opacity-50",
        "hover:border-(--ui-primary-line) hover:bg-primary hover:text-primary-foreground data-[phase=done]:border-(--ui-primary-line) data-[phase=done]:bg-primary data-[phase=done]:text-primary-foreground data-[phase=held]:border-(--ui-primary-line) data-[phase=held]:bg-primary data-[phase=held]:text-primary-foreground",
        className,
      )}
    >
      {phase === "done" ? (
        <span className="flex w-full items-center justify-center gap-1.5">
          <Ms name="check" className="size-5" />
          {done}
        </span>
      ) : (
        <>
          <Ms name={icon} className="size-5 shrink-0 translate-x-(--x)" />
          <span className="ds-slide-text min-w-0 truncate">{children}</span>
        </>
      )}
      <span role="status" className="sr-only">
        {phase === "done" && done}
      </span>
    </button>
  );
}
