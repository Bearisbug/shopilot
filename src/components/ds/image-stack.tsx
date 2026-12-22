"use client";

import { useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { Ms } from "./icons";

const SIZE = 56;
const STEP = SIZE + 4;
/** 收起时三层的位置：只往下错开，后一层窄一点，分别露出 13.5 和 8 */
const LAYERS = [
  { y: 0, scale: 1 },
  { y: 16.5, scale: 0.89 },
  { y: 27, scale: 0.81 },
];

/** 待发送图片：平时叠成一摞，沿 Y 轴最多露 3 张；鼠标移上或键盘聚焦时展开成 3 列宫格，每张可以移除。最多 9 张；没有图片时不出现 */
export function ImageStack({ images, onRemove, className }: { images: readonly string[]; onRemove: (src: string) => void; className?: string }) {
  const [open, setOpen] = useState(false);
  // 移除按钮随图片一起消失会触发失焦，这时鼠标还在上面，不能收起
  const hovering = useRef(false);
  const hover = (on: boolean) => {
    hovering.current = on;
    setOpen(on);
  };
  if (!images.length) return null;
  const cols = Math.min(images.length, 3);
  const rows = Math.ceil(images.length / 3);

  return (
    <div
      role="group"
      aria-label={`待发送图片 ${images.length} 张`}
      tabIndex={0}
      onPointerEnter={(e) => (e.pointerType === "mouse" ? hover(true) : setOpen(true))}
      onPointerLeave={(e) => e.pointerType === "mouse" && hover(false)}
      onFocus={(e) => e.target.matches(":focus-visible") && setOpen(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && !hovering.current && setOpen(false)}
      onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
      className={cn("focus-ring relative z-20 size-14 shrink-0 rounded-lg", className)}
    >
      <div
        aria-hidden="true"
        style={{ width: cols * STEP + 6, height: rows * STEP + 6, left: SIZE / 2, bottom: -5 }}
        className={cn(
          "ui-crdc absolute origin-bottom -translate-x-1/2 rounded-[14px] border bg-card shadow-float transition-[opacity,scale] duration-(--motion-duration-move) ease-(--motion-ease-enter)",
          !open && "pointer-events-none scale-75 opacity-0",
        )}
      />
      {images.map((src, i) => {
        const layer = LAYERS[Math.min(i, 2)];
        const x = ((i % 3) - (cols - 1) / 2) * STEP;
        const y = (Math.floor(i / 3) - (rows - 1)) * STEP;
        return (
          <div
            key={src}
            style={{ zIndex: images.length - i, transform: open ? `translate(${x}px, ${y}px)` : `translateY(${layer.y}px) scale(${layer.scale})` }}
            className={cn(
              "group/image absolute inset-0 transition-[transform,opacity] duration-(--motion-duration-move) ease-(--motion-ease-enter) starting:opacity-0",
              !open && i > 2 && "opacity-0",
            )}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- 本地待发送图片，不走图片优化 */}
            <img src={src} alt={`第 ${i + 1} 张`} className={cn("size-full rounded-lg object-cover", !open && "border border-card")} />
            {open && (
              <button
                type="button"
                aria-label={`移除第 ${i + 1} 张`}
                onClick={() => onRemove(src)}
                className="focus-ring absolute top-1 right-1 grid size-5 place-items-center rounded-full bg-black/60 text-white opacity-0 transition-opacity group-hover/image:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
              >
                <Ms name="close" className="size-3.5" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
