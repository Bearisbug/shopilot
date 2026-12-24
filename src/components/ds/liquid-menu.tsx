"use client";

import { useLayoutEffect, useRef } from "react";
import { useOpenedByPointer } from "@/components/ui/input-modality";
import { getSpring } from "@/lib/ds-config";
import { rgba } from "@/lib/gl";
import { LIQUID_DEFAULTS } from "@/lib/liquid/defaults";
import { type Box, canDrawLiquid, drawLiquid } from "@/lib/liquid/liquid-shader";
import { type Spring, stepSpring } from "@/lib/spring";

/** 画布比菜单和按钮多留出的一圈，像素：给粘连的弧和弹簧冲过头留位置 */
const ROOM = 48;
/** 水珠刚冒头时多大 */
const DROP = 4;
/** 刚流出来时的圆角，比面板大，前一小段是圆的水珠 */
const ROUND = 36;
/** 根部占按钮短边的几成，最大多少像素。比按钮小一圈，弧只从朝着菜单的那边长出来，不会从按钮四周漏出去 */
const ROOT = 0.7;
const ROOT_MAX = 32;
/** 冒出来多久以后根部开始收回按钮，秒 */
const HOLD = 0.14;
/** 投影和边线从冒头起渐显，几秒显完；比流动先完成 */
const SHADE_TIME = 0.32;
/* 水珠的主体：底色、圆角的曲线、边线、投影都和 menu.tsx 的 MENU_PANEL 一样，停稳换成面板自己时没有接缝。画布的圆角是正圆弧，比它小一点，只用来画粘连 */
const BODY = "ds-layer ui-crdc bg-(--ui-dock)";
const SHADE = "absolute inset-0 rounded-[inherit] border border-(--ui-dock) shadow-float inset-ring inset-ring-(--ui-menu-line) [corner-shape:inherit]";

const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), Math.max(min, max));

/** 菜单从哪儿流出来：按钮贴着菜单的那条边。二级菜单从一级的外框流出来，高低跟着触发它的那一项 */
function sourceOf(panel: HTMLElement) {
  const trigger = document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(panel.id)}"]`);
  if (!trigger) return null;
  const from = trigger.closest<HTMLElement>("[role=menu]") ?? trigger;
  const [t, f, p] = [trigger, from, panel].map((e) => e.getBoundingClientRect());
  const size = Math.min(ROOT_MAX, f.width * ROOT, f.height * ROOT);
  const x = clamp(clamp(t.x + t.width / 2, p.left + size / 2, p.right - size / 2), f.left + size / 2, f.right - size / 2);
  const y = clamp(clamp(t.y + t.height / 2, p.top + size / 2, p.bottom - size / 2), f.top + size / 2, f.bottom - size / 2);
  const side = panel.dataset.side;
  const inside = (d: number) => (side === "top" ? { x, y: f.top + d } : side === "left" ? { x: f.left + d, y } : side === "right" ? { x: f.right - d, y } : { x, y: f.bottom - d });
  return { root: inside(size / 2), drop: inside(-DROP / 2), size, rect: f, radius: parseFloat(getComputedStyle(from).borderTopLeftRadius) || 0 };
}

/** 放进菜单面板里：打开时面板像水珠一样从按钮里流出来，根部拉断后收回按钮，停稳后就是普通面板，不浮动。键盘打开、减少动态效果、不支持 WebGL2 时不播 */
export function LiquidEntry() {
  const mark = useRef<HTMLSpanElement>(null);
  const pointer = useOpenedByPointer();

  useLayoutEffect(() => {
    const wrapper = mark.current?.closest<HTMLElement>("[data-radix-popper-content-wrapper]");
    const panel = wrapper?.firstElementChild as HTMLElement | null | undefined;
    if (!wrapper || !panel || !pointer || window.matchMedia("(prefers-reduced-motion: reduce)").matches || !canDrawLiquid()) return;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    canvas.className = "ds-layer";
    canvas.ariaHidden = "true";
    canvas.style.cssText = "position:fixed;z-index:50;pointer-events:none;color:var(--ui-dock)";
    const drop = document.createElement("div");
    drop.className = BODY;
    drop.ariaHidden = "true";
    drop.style.cssText = "position:fixed;left:0;top:0;z-index:50;pointer-events:none";
    const shade = drop.appendChild(document.createElement("div"));
    shade.className = SHADE;
    // 底由画布画，面板只管内容的淡入；原来的缩放弹出不要
    panel.dataset.liquid = "";
    for (const [k, v] of [["x", "0px"], ["y", "0px"], ["scale", "1"]]) panel.style.setProperty(`--ui-pop-${k}`, v);

    let frame = 0;
    let last = 0;
    let time = 0;
    // cx、cy 是离终点还差多少
    let begun: { source: NonNullable<ReturnType<typeof sourceOf>>; x: number; y: number; scale: number; fill: ReturnType<typeof rgba>; now: Record<"cx" | "cy" | "width" | "height" | "radius" | "root", Spring> } | null = null;

    const finish = () => {
      cancelAnimationFrame(frame);
      canvas.remove();
      drop.remove();
      delete panel.dataset.liquid;
      panel.style.removeProperty("clip-path");
      for (const k of ["x", "y", "scale"]) panel.style.removeProperty(`--ui-pop-${k}`);
    };

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      // 位置还没算好时，浮层被放在屏幕外
      if (wrapper.style.transform.includes("-200%")) return;
      const p = panel.getBoundingClientRect();
      if (!begun) {
        const source = sourceOf(panel);
        if (!source) return finish();
        const { rect: f, drop: from } = source;
        const [x, y] = [Math.min(p.left, f.left) - ROOM, Math.min(p.top, f.top) - ROOM];
        const [width, height] = [Math.max(p.right, f.right) + ROOM - x, Math.max(p.bottom, f.bottom) + ROOM - y];
        const scale = Math.min(window.devicePixelRatio || 1, 3);
        Object.assign(canvas, { width: Math.round(width * scale), height: Math.round(height * scale) });
        Object.assign(canvas.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
        wrapper.before(canvas, drop);
        const at = (v: number): Spring => ({ x: v, v: 0 });
        begun = { source, x, y, scale, fill: rgba(getComputedStyle(canvas).color), now: { cx: at(from.x - p.x - p.width / 2), cy: at(from.y - p.y - p.height / 2), width: at(DROP), height: at(DROP), radius: at(ROUND), root: at(1) } };
        last = now;
      }
      const { source, now: s } = begun;
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      time += dt;
      const radius = parseFloat(getComputedStyle(panel).borderTopLeftRadius) || 0;
      const to = { cx: 0, cy: 0, width: p.width, height: p.height, radius, root: time > HOLD ? 0 : 1 };
      const shown = clamp(time / SHADE_TIME, 0, 1);
      let settled = time > HOLD && shown === 1;
      for (const k of Object.keys(to) as (keyof typeof to)[]) {
        stepSpring(s[k], to[k], getSpring(), dt);
        // 差不到 0.1 像素、也几乎不动了，换成面板自己的看不出来
        if (Math.abs(s[k].x - to[k]) > 0.1 || Math.abs(s[k].v) > 2) settled = false;
      }
      if (settled) return finish();

      const [width, height] = [Math.max(s.width.x, 0), Math.max(s.height.x, 0)];
      const body: Box = { x: p.x + p.width / 2 + s.cx.x - width / 2, y: p.y + p.height / 2 + s.cy.x - height / 2, width, height, radius: s.radius.x };
      const root = Math.max(s.root.x, 0);
      const size = source.size * root;
      const boxes = [body];
      if (root > 0.01) boxes.push({ x: source.root.x - size / 2, y: source.root.y - size / 2, width: size, height: size, radius: size / 2 });
      const { x, y, scale } = begun;
      drawLiquid(ctx, boxes.map((b) => ({ ...b, x: b.x - x, y: b.y - y })), begun.fill, scale, { blend: Math.min(LIQUID_DEFAULTS.blend, source.size) * root });
      // 水珠在按钮背后：按钮的形状挖掉
      const f = source.rect;
      ctx.save();
      ctx.scale(scale, scale);
      ctx.globalCompositeOperation = "destination-out";
      ctx.beginPath();
      ctx.roundRect(f.x - x, f.y - y, f.width, f.height, Math.min(source.radius, f.width / 2, f.height / 2));
      ctx.fill();
      ctx.restore();
      // 文字只在水珠盖到的地方露出来
      panel.style.clipPath = `inset(${body.y - p.y}px ${p.right - body.x - width}px ${p.bottom - body.y - height}px ${body.x - p.x}px round ${Math.min(body.radius, width / 2, height / 2)}px)`;
      Object.assign(drop.style, { transform: `translate(${body.x}px, ${body.y}px)`, width: `${width}px`, height: `${height}px`, borderRadius: `${Math.min(body.radius, width / 2, height / 2)}px` });
      shade.style.opacity = `${shown}`;
      // 没流完就关了：跟着面板一起淡出
      if (panel.dataset.state === "closed") canvas.style.opacity = drop.style.opacity = getComputedStyle(panel).opacity;
    };
    frame = requestAnimationFrame(draw);
    return finish;
  }, [pointer]);

  return <span ref={mark} hidden />;
}
