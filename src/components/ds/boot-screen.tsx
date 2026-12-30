"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { MediaShape } from "./media";

/** 加载页：网页还没准备好时盖住整屏，页面底色，正中是媒体占位的图形，一明一暗地脉冲。下面一行小字，一次一句轮着出，顺序由调用方排（服务器上打乱，每次打开不一样）。随首屏 HTML 一起到，不等脚本；done 之后淡出，淡完就拿掉 */
export function BootScreen({ done, lines }: { done: boolean; lines: readonly string[] }) {
  const [gone, setGone] = useState(false);
  if (gone) return null;
  return (
    <div
      role="status"
      aria-label="正在加载"
      onTransitionEnd={() => setGone(true)}
      className={cn("fixed inset-0 z-100 grid place-items-center bg-background transition-opacity duration-300 ease-out", done && "pointer-events-none opacity-0")}
    >
      <BootMark className="size-112 max-w-full" />
      <BootLines lines={lines} />
    </div>
  );
}

/** 每句停多久、淡入淡出各多久，单位秒 */
const LINE = 2.8;
const FADE = 0.4;

/** 图形下面的小字：从正中往下 60 开始，单独定位，不把图形往上顶；放进有定位的外框里。轮播用 CSS 写，脚本没到时也在换 */
export function BootLines({ lines }: { lines: readonly string[] }) {
  const n = lines.length;
  const at = (s: number) => `${((s / (n * LINE)) * 100).toFixed(2)}%`;
  return (
    <div aria-hidden="true" className="ds-lines t-body absolute inset-x-4 top-[calc(50%+3.75rem)] grid text-center text-muted-foreground *:[grid-area:1/1]">
      {/* 一轮的百分比跟着句数算；前一句淡完下一句才出，不叠字。只有一句就一直显示 */}
      {n > 1 && <style>{`@keyframes ds-line-${n}{0%,${at(LINE)},100%{opacity:0}${at(FADE)},${at(LINE - FADE)}{opacity:1}}`}</style>}
      {lines.map((line, i) => (
        <p key={i} style={n > 1 ? { animation: `ds-line-${n} ${(n * LINE).toFixed(1)}s linear ${(i * LINE).toFixed(1)}s infinite backwards` } : undefined}>
          {line}
        </p>
      ))}
    </div>
  );
}

/** 脉冲的图形本身，动画在 theme.css */
export function BootMark({ className }: { className?: string }) {
  return <MediaShape className={cn("ds-pulse text-foreground", className)} />;
}
