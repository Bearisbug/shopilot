"use client";

import type { Chart, ChartEvent } from "chart.js";
import { animate, AnimatePresence, domAnimation, LazyMotion, MotionConfig, useMotionValue, useReducedMotion, useTransform, type MotionStyle } from "motion/react";
import * as m from "motion/react-m";
import { Tooltip as TooltipPrimitive } from "radix-ui";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { OverlayMotion } from "@/components/ui/overlay-motion";
import { getSpring } from "@/lib/ds-config";
import { Tooltip, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { Ms } from "./icons";
import { MENU_SURFACE } from "./menu";

/* 悬停提示：颜色、两层边线、投影、圆角曲线都和下拉菜单同一套（浅色页黑底，暗色页白底），多一个指向目标的箭头。
   两种用法：TipContent 给按钮和文字的说明，字 12；useChartTip 给图表的读数，字 14，圆角 14，和菜单一样大 */

type Side = "top" | "right" | "bottom" | "left";

/** 箭头：长 6、底宽 13，朝下画。面板的灰线在这里断开，顺着箭头绕一圈接回去，外面同样包一圈底色 */
function Arrow(props: React.ComponentProps<"svg">) {
  const line = "M-10 -1.5H-6.5L0 5L6.5 -1.5H10";
  return (
    // 画幅写在 props 后面：Radix 会传自己的 viewBox 进来
    <svg aria-hidden="true" {...props} width="20" height="6" viewBox="-10 0 20 6" preserveAspectRatio="xMidYMid" className={cn("block overflow-visible", props.className)}>
      <path d="M-6.5 -2.5V-1.5L0 5L6.5 -1.5V-2.5Z" fill="var(--ui-menu)" />
      <path d={line} fill="none" stroke="var(--ui-menu)" strokeWidth="3" strokeLinejoin="round" />
      <path d={line} fill="none" stroke="var(--ui-menu-line)" strokeLinejoin="round" />
    </svg>
  );
}

/** 按钮、文字的悬停提示，放在 ui/tooltip 的 Tooltip 里，代替 TooltipContent。
 *  外层只管位置和弹出动画，边线画在里层：箭头按外层定位，外层自己有边线的话，动画播完那一刻箭头会错开 1px */
export function TipContent({ className, children, ...props }: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <OverlayMotion kind="pop">
        <TooltipPrimitive.Content data-slot="tooltip-content" collisionPadding={8} arrowPadding={8} className="ds-layer z-50 w-fit max-w-xs" {...props}>
          <div className={cn("ui-crdc rounded-[10px] px-2.5 py-1.5 text-xs font-medium", MENU_SURFACE, className)}>
            {children}
          </div>
          <TooltipPrimitive.Arrow asChild width={20} height={6}>
            <Arrow />
          </TooltipPrimitive.Arrow>
        </TooltipPrimitive.Content>
      </OverlayMotion>
    </TooltipPrimitive.Portal>
  );
}

/** 名字后面的「i」，平时不透明度 10%，指到、聚焦或提示开着时全显：指到、键盘聚焦或点一下，出这个数怎么算、这张表怎么读的说明。name 是它说明的那一项 */
export function InfoTip({ name, children }: { name: string; children: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      {/* 提示默认一点就关，手机上没有悬停，所以改成点了打开 */}
      <TooltipTrigger
        type="button"
        aria-label={`${name}的说明`}
        onPointerDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.preventDefault();
          setOpen(true);
        }}
        className="relative grid shrink-0 cursor-default place-items-center rounded-full opacity-10 transition-opacity duration-150 outline-none hover:opacity-100 focus-visible:opacity-100 not-data-[state=closed]:opacity-100 after:absolute after:-inset-2 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Ms name="info-fill" className="size-4" />
      </TooltipTrigger>
      <TipContent className="text-xs/4.5">{children}</TipContent>
    </Tooltip>
  );
}

type Row = { text: string; color?: string; /** 鼠标在别的颜色上，这行的字变淡 */ dim?: boolean };

/** 提示里的一个数：换数时从旧的数到新的 */
function Num({ text }: { text: string }) {
  const still = useReducedMotion();
  const goal = Number(text.replaceAll(",", ""));
  const value = useMotionValue(goal);
  const shown = useTransform(value, (v) => v.toLocaleString("en-US", { useGrouping: text.includes(","), minimumFractionDigits: text.split(".")[1]?.length ?? 0, maximumFractionDigits: text.split(".")[1]?.length ?? 0 }));
  useEffect(() => {
    if (still) return value.jump(goal);
    const run = animate(value, goal, { duration: 0.25, ease: "easeOut" });
    return () => run.stop();
  }, [value, goal, still]);
  return <m.span>{shown}</m.span>;
}

/** live 时数字滚动、颜色和深浅渐变；不写就是终态，量尺寸和静态展示用 */
function Body({ title, rows, live, className, ref }: { title?: string; rows: readonly Row[]; live?: boolean; className?: string; ref?: React.Ref<HTMLDivElement> }) {
  return (
    <div ref={ref} className={cn("w-max", className)}>
      {title && <p className="mb-0.5 text-xs/5 text-(--ui-on-menu-muted)">{title}</p>}
      {rows.map(({ text, color, dim }, i) => (
        <p key={i} className="flex items-center gap-2">
          {color && <m.span className="size-2.5 shrink-0 rounded-[3px] ring-1 ring-(--ui-on-menu)" {...(live ? { initial: false, animate: { backgroundColor: color }, transition: FADE } : { style: { backgroundColor: color } })} />}
          <m.span {...(live ? { initial: false, animate: { opacity: dim ? 0.5 : 1 }, transition: FADE } : { style: { opacity: dim ? 0.5 : 1 } })}>
            {live ? text.split(/(\d[\d,]*(?:\.\d+)?)/).map((part, k) => (k % 2 ? <Num key={k} text={part} /> : part)) : text}
          </m.span>
        </p>
      ))}
    </div>
  );
}
const SHIFT = "calc(var(--tip-shift, 0) * 1px)";
const FADE = { duration: 0.2, ease: "easeOut" } as const;

/** 面板：标题一行，下面每行一个色块加文字。side 是面板在目标的哪一边。
 *  measure 有值时是图表里会动的那种：宽高和箭头离中点多远（--tip-shift）由外面的弹簧给，里面另放一份看不见的终态用来量尺寸 */
export function TipPanel({ title, rows, side, measure, className, ...props }: { title?: string; rows: readonly Row[]; side: Side; measure?: React.Ref<HTMLDivElement> } & Omit<React.ComponentProps<typeof m.div>, "title" | "children">) {
  return (
    <m.div className={cn("ui-crdc relative w-max rounded-[14px] px-[13px] py-[9px] text-sm font-medium whitespace-nowrap tabular-nums", MENU_SURFACE, className)} {...props}>
      {measure && <Body ref={measure} title={title} rows={rows} className="invisible absolute" />}
      <Body title={title} rows={rows} live={!!measure} />
      <m.span
        key={side}
        initial={measure ? { opacity: 0 } : false}
        animate={{ opacity: 1 }}
        transition={FADE}
        className={cn(
          "absolute size-0",
          side === "top" && "top-[calc(100%+1px)] left-1/2",
          side === "bottom" && "-top-px left-1/2 rotate-180",
          side === "left" && "top-1/2 left-[calc(100%+1px)] -rotate-90",
          side === "right" && "top-1/2 -left-px rotate-90",
        )}
        style={side === "top" || side === "bottom" ? { marginLeft: SHIFT } : { marginTop: SHIFT }}
      >
        <Arrow className="absolute -left-2.5 max-w-none" />
      </m.span>
    </m.div>
  );
}

type Shown = { box: HTMLElement; x: number; y: number; title?: string; rows: (Row & { set?: number })[] };

/** Chart.js 传过来的内容里用到的几项 */
type Reading = {
  chart: { canvas: HTMLCanvasElement | null };
  tooltip: { opacity: number; caretX: number; caretY: number; title: string[]; body: { lines: string[] }[]; labelColors: { backgroundColor: unknown }[]; dataPoints: { datasetIndex: number }[] };
};

function createStore() {
  let shown: Shown | null = null;
  let over: number | undefined;
  let box: HTMLElement | null = null;
  const all = new Set<() => void>();
  const set = (next: Shown | null) => {
    if (!next && !shown) return;
    // 鼠标正指着其中一个系列的颜色时，其他行变淡
    const lit = next && next.rows.length > 1 && next.rows.some((r) => r.set === over);
    shown = next && { ...next, rows: next.rows.map((r) => ({ ...r, dim: !!lit && r.set !== over })) };
    all.forEach((f) => f());
  };
  return {
    /** 鼠标指着第几个系列的图形；没指着就是 undefined */
    point: (index: number | undefined) => {
      if (index === over) return;
      over = index;
      set(shown);
    },
    get: () => shown,
    /** 提示框放在哪张图里；收起以后还在，退场动画要用 */
    box: () => box,
    subscribe: (f: () => void) => {
      all.add(f);
      return () => void all.delete(f);
    },
    /** 传给 Chart.js 的 tooltip.external：图表算好内容和位置，由页面来画 */
    external: ({ chart, tooltip: t }: Reading) => {
      box = chart.canvas?.parentElement ?? null;
      if (!box || !t.opacity || !t.body?.length) return set(null);
      set({ box, x: t.caretX, y: t.caretY, title: t.title.join(" ") || undefined, rows: t.body.map((b, i) => ({ set: t.dataPoints[i]?.datasetIndex, text: b.lines.join(" "), color: String(t.labelColors[i]?.backgroundColor ?? "") })) });
    },
  };
}

/** 图表的悬停提示：把 external 交给 Chart.js，tip 放进图表外框里。一次列出几个系列的图再加上 follow 插件：鼠标指着哪个颜色，提示里其他颜色的字变淡 */
export function useChartTip() {
  const [store] = useState(createStore);
  // 提示框只在换一组数据时才重算，同一根柱子里上下移动要自己跟
  const [follow] = useState(() => ({
    id: "follow",
    afterEvent(chart: Pick<Chart, "getElementsAtEventForMode">, { event }: { event: ChartEvent }) {
      const out = event.type === "mouseout" || !event.native;
      store.point(out ? undefined : chart.getElementsAtEventForMode(event.native!, "nearest", { intersect: true }, false)[0]?.datasetIndex);
    },
  }));
  return [store.external, <ChartTip key="tip" store={store} />, follow] as const;
}

/** 提示框跟着鼠标跑，路程长，全局的 0.75 会晃；0.85 只冲过头不到 1% */
const DAMPING = 0.85;

/** 离目标的距离：箭头 6 加空隙 2 */
const AWAY = 8;

/** 图表的提示框一直是同一个：换一根柱子时从旧位置滑过去，宽高、箭头、数字跟着变；快慢跟全局弹簧，回弹只留一点点。第一次出现从目标那边弹出来 */
function ChartTip({ store }: { store: ReturnType<typeof createStore> }) {
  const shown = useSyncExternalStore(store.subscribe, store.get, () => null);
  const box = useSyncExternalStore(store.subscribe, store.box, () => null);
  const still = useReducedMotion();
  const body = useRef<HTMLDivElement>(null);
  /** 屏幕上没有提示框：下一次直接出现在目标旁边，不从老地方飞过来 */
  const gone = useRef(true);
  const [side, setSide] = useState<Side>("right");
  const [x, y, width, height, shift] = [useMotionValue(0), useMotionValue(0), useMotionValue(0), useMotionValue(0), useMotionValue(0)];

  // 优先放右边，放不下放左边，两边都不够（手机）放上面，上面也不够放下面
  useLayoutEffect(() => {
    const el = body.current;
    if (!shown || !el) return;
    // 左右留白 13、上下 9，再加 1px 边线
    const [w, h] = [el.offsetWidth + 28, el.offsetHeight + 20];
    const frame = shown.box.getBoundingClientRect();
    const [px, py] = [frame.left + shown.x, frame.top + shown.y];
    const next: Side = px + AWAY + w <= window.innerWidth - 8 ? "right" : px - AWAY - w >= 8 ? "left" : py - AWAY - h >= 8 ? "top" : "bottom";
    const across = next === "right" || next === "left";
    // 沿边方向不出屏幕，也不钻到页头和底栏下面；箭头跟着错开，但不进圆角
    const view = shown.box.closest(".scroll-y")?.getBoundingClientRect();
    const [center, size, from, to] = across ? [py, h, Math.max(0, view?.top ?? 0), Math.min(window.innerHeight, view?.bottom ?? Infinity)] : [px, w, 0, window.innerWidth];
    const start = Math.max(from + 8, Math.min(to - 8 - size, center - size / 2));
    const reach = Math.max(0, size / 2 - 20);
    const left = across ? (next === "right" ? shown.x + AWAY : shown.x - AWAY - w) : start - frame.left;
    const top = across ? start - frame.top : next === "top" ? shown.y - AWAY - h : shown.y + AWAY;
    const { omega } = getSpring();
    const spring = { type: "spring", stiffness: omega * omega, damping: 2 * DAMPING * omega, mass: 1 } as const;
    const jump = gone.current || still;
    for (const [value, goal] of [[x, Math.round(left)], [y, Math.round(top)], [width, w], [height, h], [shift, Math.max(-reach, Math.min(reach, center - start - size / 2))]] as const) {
      if (jump) value.jump(goal);
      else animate(value, goal, spring);
    }
    gone.current = false;
    setSide(next);
  }, [shown, still, x, y, width, height, shift]);

  if (!box) return null;
  return createPortal(
    <LazyMotion features={domAnimation}>
      <MotionConfig reducedMotion="user">
        <m.div aria-hidden="true" className="pointer-events-none absolute top-0 left-0 z-20" style={{ x, y, width, height, "--tip-shift": shift } as MotionStyle}>
          <AnimatePresence onExitComplete={() => void (gone.current = true)}>
            {shown && (
              <TipPanel
                key="tip"
                measure={body}
                title={shown.title}
                rows={shown.rows}
                side={side}
                initial={{ opacity: 0, scale: 0.94 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.12 } }}
                transition={{ type: "spring", duration: 0.35, bounce: 0.15, opacity: FADE }}
                style={{ transformOrigin: ORIGIN[side] }}
                className="size-full"
              />
            )}
          </AnimatePresence>
        </m.div>
      </MotionConfig>
    </LazyMotion>,
    box,
  );
}

/** 从贴着目标的那条边弹出来 */
const ORIGIN = { right: "0% 50%", left: "100% 50%", top: "50% 100%", bottom: "50% 0%" } as const;
