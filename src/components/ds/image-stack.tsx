"use client";

import { useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { Ms } from "./icons";
import { Media } from "./media";

const SIZE = 56;
/** 展开后每张缩到 48，间隔 4，整组抬高 16，不压住工具条 */
const TILE = 48;
const STEP = TILE + 4;
const LIFT = 16;
/** 收起时三层的位置：只往下错开，后一层窄一点，分别露出 13.5 和 8 */
const LAYERS = [
  { y: 0, scale: 1 },
  { y: 16.5, scale: 0.89 },
  { y: 27, scale: 0.81 },
];

/** 待发送图片：平时叠成一摞，沿 Y 轴最多露 3 张；鼠标移上或键盘聚焦时展开成 3 列宫格，每张可以移除。展开时背后没有底板，只有一片页面底色的模糊椭圆，把下面的内容淡掉。最多 9 张；没有图片时不出现 */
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
      {/* 模糊椭圆：比宫格宽 188、高 100，中心低 22，四周淡出。会盖到相邻的栏，外层要裁掉 */}
      <div
        aria-hidden="true"
        style={{ width: cols * STEP + 184, height: rows * STEP + 96, top: SIZE / 2 - LIFT - ((rows - 1) * STEP) / 2 + 22 }}
        className={cn(
          "pointer-events-none absolute left-1/2 -translate-1/2 rounded-[50%] bg-background blur-[40px] transition-[opacity,scale] duration-(--motion-duration-move) ease-(--motion-ease-enter)",
          !open && "scale-30 opacity-0",
        )}
      />
      {/* 接住图片之间空隙里的鼠标，移动时不会收起 */}
      {open && <div aria-hidden="true" style={{ width: cols * STEP + 4, height: rows * STEP + LIFT + 8 }} className="absolute bottom-0 left-1/2 -translate-x-1/2" />}
      {images.map((src, i) => {
        const layer = LAYERS[Math.min(i, 2)];
        const x = ((i % 3) - (cols - 1) / 2) * STEP;
        const y = (Math.floor(i / 3) - (rows - 1)) * STEP - LIFT;
        return (
          <div
            key={src}
            style={{ zIndex: images.length - i, transform: open ? `translate(${x}px, ${y}px) scale(${TILE / SIZE})` : `translateY(${layer.y}px) scale(${layer.scale})` }}
            className={cn(
              "group/image absolute inset-0 transition-[transform,opacity] duration-(--motion-duration-move) ease-(--motion-ease-enter) starting:opacity-0",
              !open && i > 2 && "opacity-0",
            )}
          >
            <Media src={src} alt={`第 ${i + 1} 张`} className="rounded-lg border border-card" />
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
