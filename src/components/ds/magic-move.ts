"use client";

import { animate, cancelFrame, frame } from "motion/react";
import { useLayoutEffect, useRef } from "react";
import { getSpring } from "@/lib/ds-config";

/* Magic move：同一张图从一处飞到另一处，落进新出现的卡片里。
   两处常在不同的滚动区里，会被各自裁掉，所以飞的是挂在 body 上的副本，落地后换成真卡片 */

type Flight = { image: HTMLElement; from: DOMRect };
const waiting = new Map<string, Flight>();

/** 起飞：image 是眼前那张图（带 data-product-image），key 是马上要出现的那张卡的 id。要在卡片出现之前调用 */
export function takeOff(key: string, image: HTMLElement | null) {
  if (!image || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  waiting.set(key, { image: image.cloneNode(true) as HTMLElement, from: image.getBoundingClientRect() });
}

/** 降落：ref 给卡片，里面要有一张 ProductImage。没有等着的图就什么也不做 */
export function useLanding<T extends HTMLElement>(key: string) {
  const card = useRef<T>(null);
  useLayoutEffect(() => {
    const flight = waiting.get(key);
    // 开发模式下 effect 会连着跑两遍，第二遍也要取得到
    queueMicrotask(() => waiting.delete(key));
    if (flight && card.current) return fly(card.current, flight);
  }, [key]);
  return card;
}

/** 对齐到屏幕像素：真卡片画出来就是对齐的，副本不对齐，换的那一下会错开半个像素 */
const snap = (v: number) => Math.round(v * window.devicePixelRatio) / window.devicePixelRatio;
const mix = (a: number, b: number, p: number) => a + (b - a) * p;

function fly(card: HTMLElement, { image, from }: Flight) {
  const spot = card.querySelector<HTMLElement>("[data-product-image]");
  if (!spot) return;
  const layer = document.createElement("div");
  layer.className = "ds-layer pointer-events-none fixed inset-0 z-40 overflow-hidden text-foreground";
  layer.setAttribute("aria-hidden", "true");
  const shell = card.cloneNode(true) as HTMLElement;
  shell.querySelector<HTMLElement>("[data-product-image]")!.style.visibility = "hidden";
  Object.assign(shell.style, { position: "absolute", left: "0", top: "0", margin: "0", maxWidth: "none", width: `${card.offsetWidth}px`, height: `${card.offsetHeight}px`, opacity: "0" });
  Object.assign(image.style, { position: "absolute", left: "0", top: "0", margin: "0", width: `${from.width}px`, height: `${from.height}px`, transformOrigin: "0 0" });
  shell.style.willChange = image.style.willChange = "transform";
  layer.append(shell, image);
  document.body.append(layer);
  card.style.opacity = "0";

  // 横向快、纵向慢，合起来先往旁边出去再落下，走一条弧线
  const at = { x: 0, y: 0 };
  const draw = () => {
    // 每帧重新量：飞的时候消息区可能在滚
    const to = spot.getBoundingClientRect();
    const box = card.getBoundingClientRect();
    const x = mix(from.x, snap(to.x), at.x);
    const y = mix(from.y, snap(to.y), at.y);
    image.style.transform = `translate(${x}px, ${y}px) scale(${mix(1, to.width / from.width, at.y)})`;
    shell.style.transform = `translate(${x - to.x + box.x}px, ${y - to.y + box.y}px)`;
    // 快到位了卡片才长出来，早了会半透明地压在别的字上
    shell.style.opacity = `${Math.min(Math.max((at.y - 0.65) / 0.3, 0), 1)}`;
  };
  draw();
  // 等这一帧别的动画都写完再量，不然会比消息区慢一帧
  frame.postRender(draw, true);
  const { omega } = getSpring();
  // 临界阻尼：落到位就停，不冲过头再退回来
  const run = (axis: "x" | "y", w: number) => animate(0, 1, { type: "spring", stiffness: w ** 2, damping: 2 * w, restDelta: 0.0005, restSpeed: 0.01, onUpdate: (v) => void (at[axis] = v) });
  const runs = [run("x", omega), run("y", omega * 0.7)];
  const land = () => {
    cancelFrame(draw);
    layer.remove();
    card.style.removeProperty("opacity");
  };
  void Promise.all(runs.map((r) => r.finished)).then(land);
  return () => {
    runs.forEach((r) => r.stop());
    land();
  };
}
