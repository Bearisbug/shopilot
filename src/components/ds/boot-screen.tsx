"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { MediaShape } from "./media";

/** 加载页：网页还没准备好时盖住整屏，页面底色，正中是媒体占位的图形，一明一暗地脉冲。随首屏 HTML 一起到，不等脚本；done 之后淡出，淡完就拿掉 */
export function BootScreen({ done }: { done: boolean }) {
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
    </div>
  );
}

/** 脉冲的图形本身，动画在 theme.css */
export function BootMark({ className }: { className?: string }) {
  return <MediaShape className={cn("ds-pulse text-foreground", className)} />;
}
