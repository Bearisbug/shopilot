"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";

/** 占位图形：外框多大就按比例铺多大，图形在正中，约占三成宽；颜色跟随文字。写在页面里，不用另外下载 */
export function MediaShape({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 1024 1024" fill="currentColor" aria-hidden="true" focusable="false" className={className}>
      <path transform="translate(360.955 436.4681)" d="M12.664 79.501l-12.664-2.23c.945 40.337 33.419 72.81 73.755 73.755l-2.23-12.664c-5.282-30.05-28.811-53.579-58.861-58.861M138.4 71.525l12.664 2.23c-.945-40.336-33.456-72.81-73.793-73.755l2.23 12.664c5.293 30.054 28.807 53.568 58.861 58.861h.038zM71.525 12.664l2.23-12.664c-40.336 .945-72.81 33.419-73.755 73.755l12.664-2.23c30.054-5.293 53.568-28.807 58.861-58.861M79.501 138.4l-2.23 12.664c40.337-.945 72.81-33.419 73.755-73.755l-12.664 2.23c-30.05 5.282-53.579 28.811-58.861 58.861M163.69 79.501l-12.664-2.23c.945 40.337 33.419 72.81 73.755 73.755l-2.23-12.664c-5.282-30.05-28.811-53.579-58.861-58.861M289.426 71.525l12.664 2.23c-.945-40.336-33.419-72.81-73.755-73.755l2.23 12.664c5.293 30.054 28.807 53.568 58.861 58.861" />
      <path transform="translate(511.9811 436.4681)" d="M71.525 12.664l2.23-12.664c-40.336 .945-72.81 33.419-73.755 73.755l12.664-2.23c30.054-5.293 53.568-28.807 58.861-58.861M79.539 138.4l-2.23 12.664c40.336-.945 72.81-33.419 73.755-73.755l-12.664 2.23c-30.05 5.282-53.579 28.811-58.861 58.861" />
    </svg>
  );
}

/** 图片和视频封面：铺满外框，底下是统一的浅灰底；contain 是完整显示、不裁切、不垫底色，看大图时用；没加载完或加载失败时，中间显示占位图形。设计系统里的媒体都用它，不直接写 img */
type MediaProps = { src: string; alt?: string; contain?: boolean; className?: string };
export function Media(props: MediaProps) {
  return <Frame key={props.src} {...props} />;
}

function Frame({ src, alt = "", contain, className }: MediaProps) {
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");
  // 缓存里的图可能在接上事件之前就加载完或失败了，挂上时先看一眼
  const check = (el: HTMLImageElement | null) => {
    if (el?.complete) setState(el.naturalWidth ? "loaded" : "failed");
  };
  return (
    <span data-media={state} className={cn("relative block size-full overflow-hidden", !contain && "bg-(--ui-media)", className)}>
      {state !== "loaded" && <MediaShape className="absolute inset-0 size-full text-foreground opacity-5" />}
      {/* eslint-disable-next-line @next/next/no-img-element -- 平台图片和本地待发送图片，按原地址显示 */}
      <img ref={check} src={src} alt={alt} onLoad={() => setState("loaded")} onError={() => setState("failed")} className={cn("absolute inset-0 size-full", contain ? "object-contain" : "object-cover", state === "failed" && "opacity-0")} />
    </span>
  );
}
