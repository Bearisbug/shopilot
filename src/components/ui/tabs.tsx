"use client"

import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { Tabs as TabsPrimitive } from "radix-ui"
import { useMarkerSlide, useMergedRef } from "./marker-slide"

function Tabs({
  className,
  orientation = "horizontal",
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      data-orientation={orientation}
      className={cn(
        "group/tabs flex gap-2 data-[orientation=horizontal]:flex-col",
        className
      )}
      {...props}
    />
  )
}

const tabsListVariants = cva(
  "group/tabs-list inline-flex w-fit items-center justify-center rounded-lg p-[3px] text-muted-foreground group-data-[orientation=horizontal]/tabs:h-8 group-data-[orientation=vertical]/tabs:h-fit group-data-[orientation=vertical]/tabs:flex-col data-[variant=line]:rounded-none",
  {
    variants: {
      variant: {
        default: "bg-muted",
        line: "gap-1 bg-transparent",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function TabsList({
  className,
  variant = "default",
  ref,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.List> &
  VariantProps<typeof tabsListVariants>) {
  // 换页签时选中底色、下划线滑到新页签，面板淡入（motion.css）
  const slide = useMarkerSlide<HTMLDivElement>('[role="tab"][data-state="active"]')
  return (
    <TabsPrimitive.List
      ref={useMergedRef(ref, slide)}
      data-slot="tabs-list"
      data-variant={variant}
      className={cn(tabsListVariants({ variant }), className)}
      {...props}
    />
  )
}

type TriggerProps = React.ComponentProps<typeof TabsPrimitive.Trigger>

/**
 * Radix 的页签在 mousedown 里自己调 focus()，Chrome 把它算成脚本聚焦，鼠标点一下也会画焦点环。
 * 鼠标点出来的这一次在元素上标 data-pointer-focus（globals.css 据此不画环），按键或失焦时去掉，键盘聚焦照常画
 */
function pointerFocusProps({ onPointerDown, onKeyDown, onBlur }: Pick<TriggerProps, "onPointerDown" | "onKeyDown" | "onBlur">): Pick<TriggerProps, "onPointerDown" | "onKeyDown" | "onBlur"> {
  return {
    onPointerDown: (e) => {
      e.currentTarget.setAttribute("data-pointer-focus", "")
      onPointerDown?.(e)
    },
    onKeyDown: (e) => {
      e.currentTarget.removeAttribute("data-pointer-focus")
      onKeyDown?.(e)
    },
    onBlur: (e) => {
      e.currentTarget.removeAttribute("data-pointer-focus")
      onBlur?.(e)
    },
  }
}

function TabsTrigger({
  className,
  ...props
}: TriggerProps) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        // 未选中的页签是要读的字：用 text-muted-foreground（工作区里是 text.supporting），对分段底和面板都不低于 4.5∶1，不用半透明的正文色（TC-OPS-057）
        "state-layer focus-ring relative inline-flex h-[calc(100%-1px)] flex-1 group-data-[orientation=horizontal]/tabs:group-data-[variant=default]/tabs-list:h-full items-center justify-center gap-1.5 rounded-md border border-transparent px-1.5 py-0.5 text-sm font-medium whitespace-nowrap text-muted-foreground group-data-[orientation=vertical]/tabs:w-full group-data-[orientation=vertical]/tabs:justify-start disabled:pointer-events-none has-data-[icon=inline-end]:pr-1 has-data-[icon=inline-start]:pl-1 group-data-[variant=default]/tabs-list:data-[state=active]:shadow-sm group-data-[variant=line]/tabs-list:data-[state=active]:shadow-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        "group-data-[variant=line]/tabs-list:bg-transparent group-data-[variant=line]/tabs-list:data-[state=active]:bg-transparent",
        "data-[state=active]:bg-card data-[state=active]:shadow-field group-data-[variant=line]/tabs-list:data-[state=active]:shadow-none data-[state=active]:text-foreground",
        "before:absolute before:bg-foreground before:opacity-0 before:transition-opacity group-data-[orientation=horizontal]/tabs:before:inset-x-0 group-data-[orientation=horizontal]/tabs:before:bottom-[-5px] group-data-[orientation=horizontal]/tabs:before:h-0.5 group-data-[orientation=vertical]/tabs:before:inset-y-0 group-data-[orientation=vertical]/tabs:before:-right-1 group-data-[orientation=vertical]/tabs:before:w-0.5 group-data-[variant=line]/tabs-list:data-[state=active]:before:opacity-100",
        className
      )}
      {...props}
      {...pointerFocusProps(props)}
    />
  )
}

function TabsContent({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn("flex-1 text-sm", className)}
      {...props}
    />
  )
}

export { Tabs, TabsList, TabsTrigger, TabsContent, tabsListVariants, pointerFocusProps }
