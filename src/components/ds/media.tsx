"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import empty from "./media-empty.svg";

/** 图片和视频封面：铺满外框，底下是统一的浅灰底；没加载完或加载失败时，中间显示占位图形。设计系统里的媒体都用它，不直接写 img */
export function Media(props: { src: string; alt?: string; className?: string }) {
  return <Frame key={props.src} {...props} />;
}

function Frame({ src, alt = "", className }: { src: string; alt?: string; className?: string }) {
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");
  // 缓存里的图可能在接上事件之前就加载完或失败了，挂上时先看一眼
  const check = (el: HTMLImageElement | null) => {
    if (el?.complete) setState(el.naturalWidth ? "loaded" : "failed");
  };
  return (
    <span data-media={state} className={cn("relative block size-full overflow-hidden bg-(--ui-media)", className)}>
      {state !== "loaded" && <span aria-hidden="true" style={{ maskImage: `url("${empty.src}")` }} className="absolute inset-0 bg-foreground opacity-5 mask-contain mask-center mask-no-repeat" />}
      {/* eslint-disable-next-line @next/next/no-img-element -- 平台图片和本地待发送图片，按原地址显示 */}
      <img ref={check} src={src} alt={alt} onLoad={() => setState("loaded")} onError={() => setState("failed")} className={cn("absolute inset-0 size-full object-cover", state === "failed" && "opacity-0")} />
    </span>
  );
}
