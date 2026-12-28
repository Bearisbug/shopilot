"use client"

import * as React from "react"
import { cn } from "@/lib/utils"
import { Popover as PopoverPrimitive } from "radix-ui"

import { useOpenedByPointer } from "@/components/ui/input-modality"
import { OverlayContext, useOverlayRoot } from "@/components/ui/overlay-lifecycle"
import { OverlayMotion } from "@/components/ui/overlay-motion"
import "./overlay.css"

function Popover({
  open,
  defaultOpen,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Root>) {
  const overlay = useOverlayRoot({ open, defaultOpen, onOpenChange })
  return (
    <OverlayContext value={overlay.state}>
      <PopoverPrimitive.Root
        data-slot="popover"
        {...props}
        open={overlay.state.open}
        onOpenChange={overlay.onOpenChange}
      />
    </OverlayContext>
  )
}

function PopoverTrigger({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Trigger>) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />
}

function PopoverContent({
  align = "center",
  sideOffset = 4,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content> & {
  /** 关掉时直接出现、收起的当帧就卸载 */
  animated?: boolean
}) {
  if (!React.useContext(OverlayContext).mounted) return null
  return (
    <PopoverPrimitive.Portal forceMount>
      <PopoverPanel align={align} sideOffset={sideOffset} {...props} />
    </PopoverPrimitive.Portal>
  )
}

/** 在 Portal 里面，随每次打开挂载：挂载时判断这次是不是指针打开的，是才播开合动画 */
function PopoverPanel({
  className,
  animated = true,
  ...props
}: React.ComponentProps<typeof PopoverContent>) {
  const pointer = useOpenedByPointer()
  const { open, exited } = React.useContext(OverlayContext)
  return (
    <OverlayMotion kind="pop" open={open} animated={pointer && animated} onExited={exited}>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        className={cn(
          "z-50 flex w-72 flex-col gap-2.5 rounded-lg bg-popover shadow-float p-2.5 text-sm text-popover-foreground border border-border outline-hidden",
          className
        )}
        {...props}
      />
    </OverlayMotion>
  )
}

function PopoverAnchor({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Anchor>) {
  return <PopoverPrimitive.Anchor data-slot="popover-anchor" {...props} />
}

function PopoverHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="popover-header"
      className={cn("flex flex-col gap-0.5 text-sm", className)}
      {...props}
    />
  )
}

function PopoverTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return (
    <div
      data-slot="popover-title"
      className={cn("font-medium", className)}
      {...props}
    />
  )
}

function PopoverDescription({
  className,
  ...props
}: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="popover-description"
      className={cn("text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
}
