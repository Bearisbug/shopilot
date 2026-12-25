"use client";

import { useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { IconButton } from "./controls";
import { Media } from "./media";
import { Modal, ModalContent, ModalHeader } from "./modal";
import type { ModuleName } from "./nav-bar";

type ViewerProps = { title: string; images: readonly string[]; /** 正在看第几张，从 0 数 */ index: number; onIndexChange: (index: number) => void };

/** 看图：用通用模态窗口完整显示一张图，左右箭头或方向键换上下张，到头接着从另一头来；底部一排缩略图。index 是 null 时关着 */
export function ImageViewer({ index, module, onClose, ...props }: Omit<ViewerProps, "index"> & { index: number | null; module: ModuleName; onClose: () => void }) {
  return (
    <Modal open={index !== null} onOpenChange={(open) => !open && onClose()}>
      <ModalContent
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

function Viewer({ title, images, index, onIndexChange }: ViewerProps) {
  const strip = useRef<HTMLDivElement>(null);
  const count = images.length;
  const go = (step: number) => onIndexChange((index + step + count) % count);
  // 缩略图多时，当前这张滚到中间
  useLayoutEffect(() => {
    const el = strip.current;
    const thumb = el?.children[index] as HTMLElement | undefined;
    if (el && thumb) el.scrollLeft = thumb.offsetLeft - (el.clientWidth - thumb.offsetWidth) / 2;
  }, [index]);

  return (
    <div className="flex h-full flex-col">
      <ModalHeader title={title} description={`第 ${index + 1} 张，共 ${count} 张`} />
      <div className="relative min-h-0 flex-1">
        <div className={cn("absolute inset-x-6 inset-y-5", count > 1 && "inset-x-18")}>
          <Media key={index} contain src={images[index]} alt={`${title}，第 ${index + 1} 张`} className="transition-opacity duration-200 starting:opacity-0 motion-reduce:transition-none" />
        </div>
        {count > 1 && (
          <>
            <IconButton variant="outline" size="m" icon="chevron_right" label="上一张" onClick={() => go(-1)} className="absolute top-1/2 left-5 -translate-y-1/2 [&_svg]:size-5! [&_svg]:rotate-180" />
            <IconButton variant="outline" size="m" icon="chevron_right" label="下一张" onClick={() => go(1)} className="absolute top-1/2 right-5 -translate-y-1/2 [&_svg]:size-5!" />
          </>
        )}
      </div>
      {count > 1 && (
        <div className="shrink-0 border-t py-4">
          {/* 上下左右留 4，当前张的外圈不会被滚动区裁掉 */}
          <div ref={strip} role="group" aria-label="缩略图" data-hscroll="intended" className="scroll-nav relative mx-auto flex w-fit max-w-full gap-2 overflow-x-auto px-6 py-1">
            {images.map((src, i) => (
              <button
                key={i}
                type="button"
                aria-label={`看第 ${i + 1} 张`}
                aria-current={i === index ? "true" : undefined}
                onClick={() => onIndexChange(i)}
                className={cn("focus-ring size-14 shrink-0 cursor-pointer rounded-lg transition-opacity", i === index ? "ring-2 ring-(--ui-primary-text) ring-offset-2 ring-offset-card" : "opacity-60 hover:opacity-100")}
              >
                <Media src={src} className="rounded-lg" />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
