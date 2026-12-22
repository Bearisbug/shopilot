"use client"

import * as React from "react"
import { cn } from "@/lib/utils"
import { Dialog as DialogPrimitive } from "radix-ui"

import { Button } from "@/components/ui/button"
import {
  OverlayBody,
  OverlayContext,
  keepFocus,
  useOverlayContent,
  useOverlayRoot,
} from "@/components/ui/overlay-lifecycle"
import { OverlayMotion } from "@/components/ui/overlay-motion"
import "./overlay.css"
import { XIcon } from "lucide-react"

function Dialog({
  open,
  defaultOpen,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  const overlay = useOverlayRoot({ open, defaultOpen, onOpenChange })
  return (
    <OverlayContext value={overlay.state}>
      <DialogPrimitive.Root
        data-slot="dialog"
        {...props}
        open={overlay.state.open}
        onOpenChange={overlay.onOpenChange}
      />
    </OverlayContext>
  )
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  onMouseDown,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  const { open } = React.useContext(OverlayContext)
  return (
    <OverlayMotion kind="fade" open={open}>
      <DialogPrimitive.Overlay
        data-slot="dialog-overlay"
        className={cn(
          "fixed inset-0 isolate z-50 bg-(--semantic-color-surface-inverse)/40",
          className
        )}
        {...props}
        onMouseDown={(event) => {
          onMouseDown?.(event)
          keepFocus(event)
        }}
      />
    </OverlayMotion>
  )
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  onCloseAutoFocus,
  onEscapeKeyDown,
  onInteractOutside,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean
}) {
  const overlay = useOverlayContent({ className, onCloseAutoFocus, onEscapeKeyDown, onInteractOutside })
  if (!overlay.mounted) return null
  return (
    <DialogPortal key={overlay.round} forceMount>
      <DialogOverlay />
      <OverlayMotion kind="dialog" open={overlay.open} onExited={overlay.exited}>
        <DialogPrimitive.Content
          data-slot="dialog-content"
          data-close-button={showCloseButton ? "" : undefined}
          className={cn(
            "fixed top-1/2 left-1/2 z-50 grid max-h-[calc(100dvh-2*max(1rem,env(safe-area-inset-top),env(safe-area-inset-bottom)))] w-full max-w-[calc(100%-2*max(1rem,env(safe-area-inset-left),env(safe-area-inset-right)))] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto overscroll-contain rounded-(--semantic-radius-lg) border border-border bg-popover shadow-field p-4 text-sm text-popover-foreground [scrollbar-color:var(--semantic-color-border-control)_transparent] [scrollbar-width:thin] sm:max-w-sm",
            overlay.className
          )}
          {...props}
          {...overlay.props}
        >
          <OverlayBody>{children}</OverlayBody>
          {showCloseButton && (
            <DialogPrimitive.Close data-slot="dialog-close" asChild>
              <Button
                variant="ghost"
                className="absolute top-2 right-2"
                size="icon-sm"
                onMouseDown={keepFocus}
              >
                <XIcon
                />
                <span className="sr-only">关闭</span>
              </Button>
            </DialogPrimitive.Close>
          )}
        </DialogPrimitive.Content>
      </OverlayMotion>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2", className)}
      {...props}
    />
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "-mx-4 -mb-4 flex flex-col-reverse gap-2 rounded-b-xl border-t bg-muted p-4 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close asChild>
          <Button variant="outline" onMouseDown={keepFocus}>
            关闭
          </Button>
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      // 右上角有关闭按钮时标题右侧让出 2rem，长标题不排到按钮底下。选择器整体包在 :where 里、不加优先级：
      // 标题自带的 pr-*、sr-only 照常生效；所在 DialogHeader 已写 pr-* 的不再让一次
      className={cn(
        "text-lg leading-snug font-semibold [:where([data-close-button]_&:not([data-slot=dialog-header][class*='pr-']_*))]:pr-8",
        className
      )}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3",
        className
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
