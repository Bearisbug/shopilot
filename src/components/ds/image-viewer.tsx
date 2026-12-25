"use client";

import { useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { Media } from "./media";
import { Modal, ModalContent, ModalLabel } from "./modal";
import type { ModuleName } from "./nav-bar";

type ViewerProps = { title: string; images: readonly string[]; /** 正在看第几张，从 0 数 */ index: number; onIndexChange: (index: number) => void; onClose: () => void };

/** 看图：图片直接浮在模态窗口的模糊背景上，不带面板，完整显示不裁切。左右箭头或方向键换上下张，到头接着从另一头来；底部一排缩略图。点图片以外的地方、右上角的叉、Esc 都能关。index 是 null 时关着 */
export function ImageViewer({ index, module, ...props }: Omit<ViewerProps, "index"> & { index: number | null; module: ModuleName }) {
  return (
    <Modal open={index !== null} onOpenChange={(open) => !open && props.onClose()}>
      <ModalContent
        bare
        module={module}
        onKeyDown={(e) => {
          const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
          if (!step || index === null) return;
          e.preventDefault();
          props.onIndexChange((index + step + props.images.length) % props.images.length);
        }}
      >
        {index !== null && <Viewer index={index} {...props} />}
      </ModalContent>
    </Modal>
  );
}

/** 点在图片画面上：img 铺满图片区，按比例缩放后两边的留白不算 */
function onPicture(e: React.MouseEvent) {
  if (!(e.target instanceof HTMLImageElement)) return false;
  const { naturalWidth: w, naturalHeight: h } = e.target;
  const box = e.target.getBoundingClientRect();
  const scale = Math.min(box.width / w, box.height / h);
  return Math.abs(e.clientX - box.x - box.width / 2) <= (w * scale) / 2 && Math.abs(e.clientY - box.y - box.height / 2) <= (h * scale) / 2;
}

function Viewer({ title, images, index, onIndexChange, onClose }: ViewerProps) {
  const strip = useRef<HTMLDivElement>(null);
  const count = images.length;
  // 缩略图多时，当前这张滚到中间
  useLayoutEffect(() => {
    const el = strip.current;
    const thumb = el?.children[index] as HTMLElement | undefined;
    if (el && thumb) el.scrollLeft = thumb.offsetLeft - (el.clientWidth - thumb.offsetWidth) / 2;
  }, [index]);

  return (
    <>
      <ModalLabel title={title} description={`第 ${index + 1} 张，共 ${count} 张`} />
      {/* 图片区：上下各留 132，屏幕矮就按比例收；宽屏左右让出箭头，窄屏箭头挪到缩略图两边 */}
      <div onClick={(e) => !onPicture(e) && onClose()} className="absolute inset-0 px-4 py-[clamp(5rem,13.5dvh,8.25rem)] md:px-[calc(11.6vw+2.625rem)]">
        <Media key={index} contain src={images[index]} alt={`${title}，第 ${index + 1} 张`} className="transition-opacity duration-200 starting:opacity-0 motion-reduce:transition-none" />
      </div>
      {count > 1 && (
        <>
          <Arrow label="上一张" onClick={() => onIndexChange((index - 1 + count) % count)} className="left-1 md:left-[calc(11.6vw-1.1875rem)]" />
          <Arrow label="下一张" next onClick={() => onIndexChange((index + 1) % count)} className="right-1 md:right-[calc(11.6vw-1.1875rem)]" />
          <div className="absolute bottom-2.75 left-1/2 max-w-[calc(100%-8rem)] -translate-x-1/2">
            {/* 四周多留 4 给焦点环，不会被滚动区裁掉 */}
            <div ref={strip} role="group" aria-label="缩略图" data-hscroll="intended" className="scroll-nav relative flex gap-1.5 overflow-x-auto p-1">
              {images.map((src, i) => (
                <button key={i} type="button" aria-label={`看第 ${i + 1} 张`} aria-current={i === index ? "true" : undefined} onClick={() => onIndexChange(i)} className="focus-ring size-12 shrink-0 cursor-pointer rounded-lg">
                  <Media src={src} className="rounded-lg" />
                </button>
              ))}
            </div>
          </div>
        </>
      )}
    </>
  );
}

/** 箭头和右上角的叉同一种细线：画面 18×36，点按范围 56 */
function Arrow({ label, next, onClick, className }: { label: string; next?: boolean; onClick: () => void; className: string }) {
  return (
    <button type="button" aria-label={label} onClick={onClick} className={cn("focus-ring state-layer absolute bottom-2 grid size-14 cursor-pointer place-items-center rounded-full md:top-1/2 md:bottom-auto md:-translate-y-1/2", className)}>
      <svg viewBox="0 0 18 36" fill="none" stroke="currentColor" strokeWidth="1.25" aria-hidden="true" className={cn("h-9 w-4.5 overflow-visible max-md:h-6 max-md:w-3", next && "rotate-180")}>
        <path d="M18 0 0 18 18 36" />
      </svg>
    </button>
  );
}
