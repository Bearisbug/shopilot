"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { Ms } from "./icons";
import { ImageViewer } from "./image-viewer";
import { Media } from "./media";
import type { ModuleName } from "./nav-bar";

const SIZE = 56;
/** 展开后每张缩到 48，间隔 4，整组抬高 8，不压住工具条 */
const TILE = 48;
const STEP = TILE + 4;
const LIFT = 8;
/** 收起时三层的位置：只往下错开，后一层窄一点，分别露出 13.5 和 8 */
const LAYERS = [
  { y: 0, scale: 1 },
  { y: 16.5, scale: 0.89 },
  { y: 27, scale: 0.81 },
];
/** 不足 3 张时从上往下少：2 张占下面两层，1 张只占最下面最小的那层 */
const layerOf = (i: number, count: number) => LAYERS[Math.min(i, 2) + 3 - Math.min(count, 3)];

/** 鼠标停稳才展开，路过不弹；离开后等一小会儿再收，手抖出去马上回来不会闪，毫秒 */
const OPEN_DELAY = 60;
const CLOSE_DELAY = 160;
/** 展开后热区比宫格四周多出的一圈 */
const PAD = 12;

const gridOf = (count: number) => ({ cols: Math.min(count, 3), rows: Math.ceil(count / 3) });

/** 待发送图片：平时叠成一摞，沿 Y 轴最多露 3 张；鼠标移上或键盘聚焦时展开成 3 列宫格，点一张用模态窗口看大图，右上角可以移除。只有一张时不展开，移除按钮一直显示。展开时背后没有底板，只有一片页面底色的模糊椭圆，把下面的内容淡掉。最多 9 张；没有图片时不出现 */
export function ImageStack({ images, onRemove, module = "wb", className }: { images: readonly string[]; onRemove: (src: string) => void; module?: ModuleName; className?: string }) {
  const [open, setOpen] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);
  // 展开时有几张：热区按这个算，连着移除时不会因为宫格变小把鼠标甩到外面
  const [held, setHeld] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // 移除按钮随图片一起消失会触发失焦，这时鼠标还在上面，不能收起
  const hovering = useRef(false);
  useEffect(() => () => clearTimeout(timer.current), []);
  // 只有一张时不展开：直接点开、直接移除
  const single = images.length === 1;
  const show = (on: boolean) => {
    clearTimeout(timer.current);
    if (on) setHeld(images.length);
    setOpen(on && !single);
  };
  const remove = (src: string) => {
    // 剩最后一张时热区随之撤掉，收不到移出事件，这里直接收起
    if (images.length === 2) {
      hovering.current = false;
      show(false);
    }
    onRemove(src);
  };
  const hover = (on: boolean) => {
    hovering.current = on;
    clearTimeout(timer.current);
    if (on !== open) timer.current = setTimeout(() => show(on), on ? OPEN_DELAY : CLOSE_DELAY);
  };
  if (!images.length) return null;
  const { cols, rows } = gridOf(images.length);
  const front = layerOf(0, images.length);
  const area = gridOf(Math.max(held, images.length));

  return (
    <>
      <div
        role="group"
        aria-label={`待发送图片 ${images.length} 张`}
        tabIndex={single ? undefined : 0}
        onPointerEnter={(e) => (e.pointerType === "mouse" ? hover(true) : show(true))}
        onPointerLeave={(e) => e.pointerType === "mouse" && hover(false)}
        onFocus={(e) => e.target.matches(":focus-visible") && show(true)}
        onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && !hovering.current && show(false)}
        onKeyDown={(e) => e.key === "Escape" && viewing === null && show(false)}
        className={cn("focus-ring pointer-events-none relative z-20 size-14 shrink-0 rounded-lg", className)}
      >
        {/* 热区是固定的两块，不跟着图片的动画走：第一块是收起时的一摞，露在下面的两张也算，展开后仍然有效，鼠标停在哪张上都不会一开一合；第二块展开后才有，盖住整个宫格 */}
        {!single && <div aria-hidden="true" style={{ top: open ? 0 : front.y + (SIZE * (1 - front.scale)) / 2 }} className={cn("pointer-events-auto absolute inset-x-0 -bottom-6", open && "-inset-x-2 -bottom-8")} />}
        {open && <div aria-hidden="true" style={{ width: area.cols * STEP - 4 + PAD * 2, height: area.rows * STEP - 4 + PAD * 2, bottom: (SIZE - TILE) / 2 + LIFT - PAD }} className="pointer-events-auto absolute left-1/2 -translate-x-1/2" />}
        {/* 模糊椭圆：比宫格宽 188、高 100，中心低 22，四周淡出。会盖到相邻的栏，外层要裁掉 */}
        <div
          aria-hidden="true"
          style={{ width: cols * STEP + 184, height: rows * STEP + 96, top: SIZE / 2 - LIFT - ((rows - 1) * STEP) / 2 + 22 }}
          className={cn(
            "pointer-events-none absolute left-1/2 -translate-1/2 rounded-[50%] bg-background blur-[40px] transition-[opacity,scale] duration-(--motion-duration-move) ease-(--motion-ease-enter)",
            !open && "scale-30 opacity-0",
          )}
        />
        {images.map((src, i) => {
          const layer = layerOf(i, images.length);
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
              <button type="button" aria-label={`打开第 ${i + 1} 张`} tabIndex={open || single ? 0 : -1} onClick={() => setViewing(i)} className={cn("focus-ring block size-full cursor-pointer rounded-lg", (open || single) && "pointer-events-auto")}>
                <Media src={src} className="rounded-lg border border-card" />
              </button>
              {(open || single) && (
                // 图标小，点按范围往外多留 5
                <button
                  type="button"
                  aria-label={`移除第 ${i + 1} 张`}
                  onClick={() => remove(src)}
                  className={cn(
                    "focus-ring pointer-events-auto absolute top-0.5 right-0.5 grid size-4.5 cursor-pointer place-items-center rounded-full bg-black/60 text-white transition-opacity before:absolute before:-inset-1.25",
                    !single && "opacity-0 group-hover/image:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100",
                  )}
                >
                  <Ms name="delete" className="size-3" />
                </button>
              )}
            </div>
          );
        })}
      </div>
      {/* 放在外面：窗口里的鼠标和按键事件会沿 React 树传上来，不能传给热区 */}
      <ImageViewer title="待发送图片" module={module} images={images} index={viewing} onIndexChange={setViewing} onClose={() => setViewing(null)} />
    </>
  );
}
