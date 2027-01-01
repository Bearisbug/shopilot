"use client";

import { animate } from "motion/mini";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useEffectEvent, useLayoutEffect, useRef } from "react";
import { Dialog, DialogPortal } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { keepFocus, OverlayBody, useOverlayContent } from "@/components/ui/overlay-lifecycle";
import { dsTiming } from "@/lib/ds-config";
import { EASE, MOTION } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { BlockTitle } from "./data";
import { Ms, type MsName } from "./icons";
import type { Palette } from "./nav-bar";

export const Modal = Dialog;

// 最近一次按下的位置，窗口从这里长出来；键盘打开的从中心长
let pressed: { x: number; y: number } | null = null;
if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", (e) => void (pressed = { x: e.clientX, y: e.clientY }), true);
  document.addEventListener("keydown", () => void (pressed = null), true);
}

/** 先看到内容，再出现浮在内容外面的操作（关闭按钮，看图的箭头和缩略图；不是按钮的写 data-control）：打开后等 0.4 秒，内容到位了才淡入；关的时候它们先走。
 *  面板里的一切都是内容，包括按钮和输入框，跟面板一起出现，不分先后 */
const CONTROLS_DELAY = 400;

/**
 * 开合分三层，各走各的节奏：
 * 背景从清晰慢慢变糊（调模糊半径，不是整层淡入，不会出现清晰和模糊叠在一起的重影）；窗口连同里面的全部内容从点的那一行长出来，用全局弹簧；
 * 浮在内容外面的操作最后淡入。关的时候整体缩回同一个方向，背景同时变清晰。减少动态效果时只淡入淡出
 */
function useModalMotion(open: boolean, bare: boolean | undefined, panel: React.RefObject<HTMLDivElement | null>, onExited: () => void) {
  const overlay = useRef<HTMLDivElement>(null);
  const tint = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const exited = useEffectEvent(onExited);

  useLayoutEffect(() => {
    const [o, t, p, b, c] = [overlay, tint, panel, body, close].map((r) => r.current);
    if (!o || !t || !p || !b || !c) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const fade = { duration: 0.2, ease: EASE.enter };
    const leave = { duration: 0.22, ease: EASE.move };
    const controls = [...(bare ? b.querySelectorAll("button, [data-control]") : []), c];
    const running: ReturnType<typeof animate>[] = [];
    const play = (...args: Parameters<typeof animate>) => {
      const a = animate(...args);
      running.push(a);
      return a;
    };

    if (open) {
      const settle = (el: HTMLElement, a: ReturnType<typeof animate>) => void a.finished.then(() => ["opacity", "transform", "backdrop-filter"].forEach((k) => el.style.removeProperty(k)));
      play(t, { opacity: [0, 1] }, { duration: 0.45, ease: EASE.enter });
      controls.forEach((el) => el.animate([{ opacity: 0 }, {}], { duration: 250, delay: CONTROLS_DELAY, easing: "ease-out", fill: "backwards" }));
      if (still) play(p, { opacity: [0, 1] }, fade);
      else {
        if (pressed) p.style.transformOrigin = `${pressed.x - (window.innerWidth - p.offsetWidth) / 2}px ${pressed.y - (window.innerHeight - p.offsetHeight) / 2}px`;
        settle(o, play(o, { backdropFilter: ["blur(0px)", "blur(40px)"] }, { duration: 0.45, ease: EASE.enter }));
        play(p, { opacity: [0, 1] }, fade);
        settle(p, play(p, { transform: ["scale(0.9)", "scale(1)"] }, dsTiming(p, MOTION.enter)));
      }
    } else {
      play(t, { opacity: 0 }, leave);
      controls.forEach((el) => el.animate([{}, { opacity: 0 }], { duration: 100, easing: "ease-out", fill: "forwards" }));
      if (!still) play(o, { backdropFilter: ["blur(40px)", "blur(0px)"] }, leave);
      play(p, still ? { opacity: 0 } : { opacity: 0, transform: "scale(0.95)" }, { ...leave, duration: 0.18 });
      Promise.all(running.map((a) => a.finished)).then(() => exited());
    }
    return () => running.forEach((a) => a.stop());
  }, [open, bare, panel]);
  return { overlay, tint, body, close };
}

/** 窗口只用这几种宽高比，从扁到高 */
export const MODAL_RATIOS = ["3:2", "4:3", "1:1", "3:4", "2:3"] as const;
export type ModalRatio = (typeof MODAL_RATIOS)[number];
/** 宽度按内容的疏密挑一档，宁小勿空：s 560 放一栏的列表、表单，m 880 放一条数据的详情，l 1280 只给横着三栏的图表和左右布局的设置。屏幕矮时窗口按比例一起缩，缩到比 min 还窄的比例不用，字会挤 */
const MODAL_WIDTH = { s: { width: 560, min: 480 }, m: { width: 880, min: 800 }, l: { width: 1280, min: 970 } };

/** 从扁到高试，用第一个不用滚就放得下的；都放不下用最高的，在里面滚。打开时定一次，屏幕大小变了再定，开着时内容增减不变形 */
function useRatio(panel: React.RefObject<HTMLDivElement | null>, size: keyof typeof MODAL_WIDTH, fixed?: ModalRatio, bare?: boolean) {
  useLayoutEffect(() => {
    const box = panel.current?.parentElement;
    if (!box || bare) return;
    const shape = (r: ModalRatio) => {
      box.dataset.ratio = r;
      box.style.setProperty("--modal-ratio", r.replace(":", "/"));
    };
    const pick = () => {
      if (fixed) return shape(fixed);
      const min = Math.min(MODAL_WIDTH[size].min, window.innerWidth - 32);
      let last: ModalRatio = MODAL_RATIOS[0];
      for (const r of MODAL_RATIOS) {
        shape(r);
        if (box.offsetWidth < min) break;
        last = r;
        if ([...box.querySelectorAll(".scroll-y")].every((el) => el.scrollHeight <= el.clientHeight)) return;
      }
      shape(last);
    };
    pick();
    window.addEventListener("resize", pick);
    return () => window.removeEventListener("resize", pick);
  }, [panel, size, fixed, bare]);
}

/**
 * 模态窗口：白底，圆角 32，面板外面套两圈 1px 边线（里 --ui-modal-line，外 --ui-modal-edge；外圈用 outline，半透明时两圈才不会叠色），居中。
 * 外形只用 MODAL_RATIOS 里的比例，按内容多少自动挑，见 useRatio；size 是宽度的三档，见 MODAL_WIDTH；ratio 指定死一种。尽量占满屏幕：最高 960，上下各留 24；窗口宽到会碰到右上角的关闭按钮时，上下改留 64。手机上不按比例，占满宽。
 * 背后整页模糊并盖一层浅色，靠底部渐变到页面底色，黑色底栏不会透上来。关闭按钮在窗口外、屏幕右上角；点窗口外、按 Esc 也能关。
 * bare 是没有面板的铺满整屏，内容直接放在模糊背景上（看图用），这时点空白处要由内容自己关。
 * 窗口挂在 body 上，拿不到外层的模块色，用 module 说明是哪个模块。里面必须有 ModalHeader 或 ModalLabel（读屏靠它报标题）
 */
export function ModalContent({ module, bare, size = "s", ratio, className, onEscapeKeyDown, children, ...props }: { module: Palette; bare?: boolean } & Shape & React.ComponentProps<typeof DialogPrimitive.Content>) {
  const overlay = useOverlayContent({ onEscapeKeyDown });
  if (!overlay.mounted) return null;
  return (
    <DialogPortal key={overlay.round} forceMount>
      <ModalPanel module={module} bare={bare} size={size} ratio={ratio} className={className} overlay={overlay} {...props}>
        {children}
      </ModalPanel>
    </DialogPortal>
  );
}

type Shape = { /** 宽度档，默认 s */ size?: keyof typeof MODAL_WIDTH; /** 不写就按内容挑 */ ratio?: ModalRatio };

/** 随每次打开挂载 */
function ModalPanel({ module, bare, size = "s", ratio, className, style, overlay, children, ...props }: { module: Palette; bare?: boolean } & Shape & { overlay: ReturnType<typeof useOverlayContent> } & React.ComponentProps<typeof DialogPrimitive.Content>) {
  const panel = useRef<HTMLDivElement>(null);
  // 先定外形再播动画，动画要量窗口的大小
  useRatio(panel, size, ratio, bare);
  const { overlay: overlayRef, tint, body, close } = useModalMotion(overlay.open, bare, panel, overlay.exited);
  return (
    <>
      <DialogPrimitive.Overlay ref={overlayRef} data-slot="dialog-overlay" data-module={module} onMouseDown={keepFocus} className="ds-layer fixed inset-0 isolate z-50 backdrop-blur-[40px]">
        <div ref={tint} className="size-full bg-linear-to-b from-(--ui-scrim) from-[calc(100%-15rem)] to-(--background) to-[calc(100%-3rem)]" />
      </DialogPrimitive.Overlay>
      <DialogPrimitive.Content
        data-slot="dialog-content"
        data-module={module}
        // 打开时焦点落在窗口本身，不替用户先选中某个按钮
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }}
        className={cn("ds-layer fixed top-1/2 left-1/2 z-50 -translate-1/2 text-sm text-foreground outline-hidden", bare ? "h-dvh w-screen" : "max-sm:h-[calc(100dvh-8rem)] max-sm:w-[calc(100vw-2rem)] sm:aspect-(--modal-ratio) sm:w-[min(var(--modal-width),60rem*var(--modal-ratio),max(min(100vw-2rem,(100dvh-8rem)*var(--modal-ratio)),min(100vw-8rem,(100dvh-3rem)*var(--modal-ratio))))]", className)}
        style={{ "--modal-width": `${MODAL_WIDTH[size].width / 16}rem`, ...style } as React.CSSProperties}
        {...props}
        {...overlay.props}
      >
        <div ref={panel} className={cn("h-full", !bare && "ui-crdc overflow-hidden rounded-[2rem] bg-card shadow-(--ui-shadow-lg) ring-1 ring-(--ui-modal-line) outline-1 outline-offset-1 outline-(--ui-modal-edge)")}>
          <div ref={body} className={cn("h-full", bare ? "relative" : "scroll-y overscroll-contain")}>
            <OverlayBody>{children}</OverlayBody>
          </div>
        </div>
        {/* 位置按屏幕算：窗口居中，往外退到屏幕边，再缩进来 */}
        <DialogPrimitive.Close
          ref={close}
          aria-label="关闭"
          onMouseDown={keepFocus}
          className="focus-ring state-layer absolute top-[calc((100%-100dvh)/2+var(--inset))] right-[calc((100%-100vw)/2+var(--inset))] grid size-11 place-items-center rounded-full [--inset:0.625rem] [@media(min-width:92rem)_and_(min-height:52rem)]:[--inset:3.25rem]"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.25" aria-hidden="true" className="size-6">
            <path d="M0 0 24 24M24 0 0 24" />
          </svg>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </>
  );
}

/** 窗口标题：和页面标题同一档 36/40 加一行说明，右边 children 放跟整条数据有关的操作 */
export function ModalHeader({ title, description, children }: { title: string; description: string; children?: React.ReactNode }) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-x-8 border-b pr-7.5 pl-6">
      <div className="min-w-0 pt-5 pb-4">
        <DialogPrimitive.Title className="t-title">{title}</DialogPrimitive.Title>
        <DialogPrimitive.Description className="t-body mt-1 font-medium">{description}</DialogPrimitive.Description>
      </div>
      {children}
    </header>
  );
}

/** 只给读屏的标题，画面上不出现；bare 窗口用 */
export function ModalLabel({ title, description }: { title: string; description: string }) {
  return (
    <div className="sr-only">
      <DialogPrimitive.Title>{title}</DialogPrimitive.Title>
      <DialogPrimitive.Description aria-live="polite">{description}</DialogPrimitive.Description>
    </div>
  );
}

/**
 * 左右布局：窗口里有几页设置时用。header（放 ModalHeader）和左边的导航都不跟着滚，右边内容自己滚，换页从头开始。
 * 左边宽 224，一项两行：名字和一行灰字，前面 20 的图标；选中的是灰底圆角 10，图标变主色，换页时灰底滑过去；指到只变字色。mark 在名字后面点一个点，表示这一页有没保存的改动。
 * 窄于 768 时导航改成横排，放在内容上面，只留图标和名字
 */
export function ModalSplit<T extends string>({ label, header, items, value, onValueChange, children }: { label: string; header: React.ReactNode; items: readonly { value: T; label: string; note: string; icon: MsName; mark?: boolean }[]; value: T; onValueChange: (v: T) => void; children: React.ReactNode }) {
  return (
    <Tabs orientation="vertical" value={value} onValueChange={(v) => onValueChange(v as T)} className="h-full min-h-0 flex-col gap-0">
      {header}
      <div className="flex min-h-0 flex-1 max-md:flex-col">
        <TabsList aria-label={label} className="h-auto! w-56 shrink-0 flex-col justify-start gap-1 rounded-none border-r bg-transparent p-3 max-md:w-full max-md:flex-row! max-md:overflow-x-auto max-md:border-r-0 max-md:border-b max-md:p-2 max-md:[scrollbar-width:none]">
          {items.map((t) => (
            <TabsTrigger
              key={t.value}
              value={t.value}
              className="group/item h-auto flex-none items-start justify-start gap-3 rounded-lg border-0 px-3 py-2.5 text-left transition-colors select-none before:hidden after:hidden hover:text-foreground group-data-[variant=default]/tabs-list:data-[state=active]:shadow-none data-[state=active]:bg-muted data-[state=active]:shadow-none max-md:w-auto! max-md:items-center max-md:gap-2 max-md:py-2"
            >
              <Ms name={t.icon} className="size-5 group-data-[state=active]/item:text-(--ui-primary-text) max-md:size-4.5" />
              <span className="min-w-0">
                <span className="flex items-center gap-1.5">
                  {t.label}
                  {t.mark && <span role="img" aria-label="有改动没保存" className="size-1.5 rounded-full bg-primary" />}
                </span>
                <span className="mt-0.5 block text-xs/4.5 font-normal whitespace-normal text-muted-foreground max-md:hidden">{t.note}</span>
              </span>
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent key={value} value={value} className="scroll-y focus-ring min-h-0 min-w-0 flex-1 overscroll-contain [--focus-ring-offset:-3px]">
          {/* 滑杆的玻璃画布比滑杆宽一圈，裁在内容区里，不撑出横向滚动 */}
          <div className="overflow-x-clip">{children}</div>
        </TabsContent>
      </div>
    </Tabs>
  );
}

/** 窗口里的分区：标题 20/28，下面可以跟一行说明 */
export function ModalSection({ title, note, action, className, children }: { title: string; note?: string; action?: React.ReactNode; className?: string; children?: React.ReactNode }) {
  return (
    <section className={cn("relative min-w-0 px-6 pt-5", className)}>
      <h3 className="text-xl/7 font-medium">{title}</h3>
      {note && <p className="t-body font-medium">{note}</p>}
      {action && <div className="absolute top-4.5 right-7.5">{action}</div>}
      {children}
    </section>
  );
}

/** 窗口里的一块设置：标题和内容隔 16，左右 24，块与块之间一条 1px 线，最后一块没有线。用在左右布局的右边 */
export function ModalBlock({ title, note, info, className, children }: { title: string; note?: string; info?: string; className?: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className={cn("border-b px-6 pt-5 pb-6 last:border-b-0", className)}>
      <BlockTitle title={title} note={note} info={info} className="mb-4" />
      {children}
    </section>
  );
}
