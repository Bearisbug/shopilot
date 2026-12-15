"use client";

import Image from "next/image";
import { useEffect, useRef } from "react";

// 每张图有两行，每行四帧。首张静帧独立加载，滚动时才解码附近的视角。
const SIDE = 768;
const COLUMNS = 4;
const PER_SHEET = COLUMNS * 2;
const LAST = 47;

export function SignalSculpture() {
  const surface = useRef<HTMLCanvasElement>(null);
  const poster = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const canvas = surface.current;
    const still = poster.current;
    const intro = canvas?.closest<HTMLElement>("#intro");
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !still || !intro) return;
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (connection?.saveData) return;

    const sheets = new Map<number, HTMLImageElement>();
    let pending = 0;
    let frame = 0;
    let angle = 0;
    let target = 0;
    let previous = 0;
    let hover = false;
    let visible = true;

    function schedule() {
      if (visible && !pending && !preference.matches) pending = requestAnimationFrame(draw);
    }

    function sheet(index: number) {
      const cached = sheets.get(index);
      if (cached) return cached;
      const image = new window.Image();
      image.decoding = "async";
      image.fetchPriority = "low";
      image.onload = schedule;
      image.src = `/site/signal-${index}.webp`;
      sheets.set(index, image);
      return image;
    }

    function release() {
      cancelAnimationFrame(pending);
      pending = 0;
      for (const image of sheets.values()) image.onload = null;
      sheets.clear();
    }

    const draw = (time: number) => {
      pending = 0;
      if (!visible || preference.matches) return;
      const dt = Math.min(50, time - previous);
      previous = time;
      angle += (target - angle) * (1 - Math.exp(-dt / 86));
      if (Math.abs(target - angle) < 0.06) angle = target;
      else schedule();
      const next = Math.round(angle);
      if (frame === next) return;
      if (next === 0) {
        canvas.hidden = true;
        still.style.visibility = "";
        frame = 0;
        return;
      }

      const page = Math.floor(next / PER_SHEET);
      const image = sheet(page);
      const neighbor = page + Math.sign(target - frame);
      if (neighbor >= 0 && neighbor * PER_SHEET <= LAST) sheet(neighbor);
      for (const [key, old] of sheets) {
        if (key !== page && key !== neighbor) {
          old.onload = null;
          sheets.delete(key);
        }
      }
      if (!image.complete || !image.naturalWidth) return;
      ctx.clearRect(0, 0, SIDE, SIDE);
      ctx.drawImage(image, (next % COLUMNS) * SIDE, Math.floor((next % PER_SHEET) / COLUMNS) * SIDE, SIDE, SIDE, 0, 0, SIDE, SIDE);
      canvas.hidden = false;
      still.style.visibility = "hidden";
      frame = next;
    };

    const measure = () => {
      if (preference.matches) {
        canvas.hidden = true;
        still.style.visibility = "";
        frame = angle = target = 0;
        release();
        return;
      }
      if (!visible) return;
      const length = Math.max(1, intro.offsetHeight - window.innerHeight * 0.4);
      const scroll = Math.max(0, Math.min(1, window.scrollY / length));
      target = LAST * (scroll + (hover ? (1 - scroll) * 0.42 : 0));
      schedule();
    };
    const art = canvas.parentElement!;
    const point = (event: PointerEvent) => {
      hover = event.type === "pointerenter" && event.pointerType === "mouse";
      measure();
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) measure();
      else release();
    });
    observer.observe(art);
    window.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    preference.addEventListener("change", measure);
    art.addEventListener("pointerenter", point);
    art.addEventListener("pointerleave", point);
    measure();
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
      preference.removeEventListener("change", measure);
      art.removeEventListener("pointerenter", point);
      art.removeEventListener("pointerleave", point);
      release();
    };
  }, []);

  return (
    <span aria-hidden className="relative block aspect-square w-full">
      <Image ref={poster} src="/site/signal.webp" width={1344} height={1344} alt="" unoptimized preload className="size-full" />
      <canvas ref={surface} hidden width={SIDE} height={SIDE} className="absolute inset-0 size-full" />
    </span>
  );
}
