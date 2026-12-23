"use client";

import { Dialog as DialogPrimitive } from "radix-ui";
import { Dialog, DialogOverlay, DialogPortal } from "@/components/ui/dialog";
import { keepFocus, OverlayBody, useOverlayContent } from "@/components/ui/overlay-lifecycle";
import { OverlayMotion } from "@/components/ui/overlay-motion";
import { cn } from "@/lib/utils";
import type { ModuleName } from "./nav-bar";

export const Modal = Dialog;

/**
 * 模态窗口：白底，圆角 32，最大 1024×700，居中；内容再长也只开这么大，在里面滚。屏幕小就四周各留一点，上下留出关闭按钮的位置。
 * 背后整页模糊并盖一层浅色，靠底部渐变到页面底色，黑色底栏不会透上来。关闭按钮在窗口外、屏幕右上角；点窗口外、按 Esc 也能关。
 * 窗口挂在 body 上，拿不到外层的模块色，用 module 说明是哪个模块。里面必须有 ModalHeader（读屏靠它报标题）
 */
export function ModalContent({ module, className, children, ...props }: { module: ModuleName } & React.ComponentProps<typeof DialogPrimitive.Content>) {
  const overlay = useOverlayContent({});
  if (!overlay.mounted) return null;
  return (
    <DialogPortal key={overlay.round} forceMount>
      <DialogOverlay className="ds-layer bg-transparent bg-linear-to-b from-white/25 from-[calc(100%-15rem)] to-(--background) to-[calc(100%-3rem)] backdrop-blur-[40px]" />
      <OverlayMotion kind="dialog" open={overlay.open} onExited={overlay.exited}>
        <DialogPrimitive.Content
          data-slot="dialog-content"
          data-module={module}
          // 打开时焦点落在窗口本身，不替用户先选中某个按钮
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement).focus();
          }}
          className={cn("ds-layer fixed top-1/2 left-1/2 z-50 h-[min(43.75rem,100dvh-8rem)] w-[min(64rem,100vw-2rem)] -translate-1/2 text-sm text-foreground outline-hidden", className)}
          {...props}
          {...overlay.props}
        >
          <div className="ui-crdc h-full overflow-hidden rounded-[2rem] bg-card shadow-(--ui-shadow-lg) ring-1 ring-black/10">
            <div className="scroll-y h-full overscroll-contain">
              <OverlayBody>{children}</OverlayBody>
            </div>
          </div>
          {/* 位置按屏幕算：窗口居中，往外退到屏幕边，再缩进来 */}
          <DialogPrimitive.Close
            aria-label="关闭"
            onMouseDown={keepFocus}
            className="focus-ring state-layer absolute top-[calc((100%-100dvh)/2+var(--inset))] right-[calc((100%-100vw)/2+var(--inset))] grid size-11 place-items-center rounded-full [--inset:0.625rem] [@media(min-width:75rem)_and_(min-height:52rem)]:[--inset:3.25rem]"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.25" aria-hidden="true" className="size-6">
              <path d="M0 0 24 24M24 0 0 24" />
            </svg>
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </OverlayMotion>
    </DialogPortal>
  );
}

/** 窗口标题：和页面标题同一档 36/40 加一行说明，右边 children 放跟整条数据有关的操作 */
export function ModalHeader({ title, description, children }: { title: string; description: string; children?: React.ReactNode }) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-x-8 border-b pr-7.5 pl-6">
      <div className="min-w-0 pt-5 pb-4">
        <DialogPrimitive.Title className="t-title">{title}</DialogPrimitive.Title>
        <DialogPrimitive.Description className="t-body mt-1 font-medium">{description}</DialogPrimitive.Description>
      </div>
      {children}
    </header>
  );
}

/** 窗口里的分区：标题 20/28，下面可以跟一行说明 */
export function ModalSection({ title, note, action, className, children }: { title: string; note?: string; action?: React.ReactNode; className?: string; children?: React.ReactNode }) {
  return (
    <section className={cn("relative min-w-0 px-6 pt-5", className)}>
      <h3 className="text-xl/7 font-medium">{title}</h3>
      {note && <p className="t-body font-medium">{note}</p>}
      {action && <div className="absolute top-4.5 right-7.5">{action}</div>}
      {children}
    </section>
  );
}
