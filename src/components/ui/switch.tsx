"use client"

import * as React from "react"
import { cn } from "@/lib/utils"
import { Switch as SwitchPrimitive } from "radix-ui"

function Switch({
  className,
  size = "default",
  ...props
}: React.ComponentProps<typeof SwitchPrimitive.Root> & {
  size?: "sm" | "default"
}) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      className={cn(
        "focus-ring peer group/switch relative inline-flex shrink-0 items-center rounded-full border border-transparent group-has-[:focus-visible]/field-label:border-transparent after:absolute after:-inset-x-3 after:-inset-y-2 aria-invalid:border-destructive data-[size=default]:h-[18.4px] data-[size=default]:w-[32px] data-[size=sm]:h-[14px] data-[size=sm]:w-[24px] data-[state=checked]:bg-(--semantic-color-text-link) data-[state=unchecked]:bg-input data-disabled:cursor-not-allowed data-disabled:opacity-(--state-disabled)",
        // 关着且可用的开关：轨道底色对面板太淡，描一圈控件边线色，外缘对面板不低于 3∶1（TC-OPS-057）。
        // 边框一直占 1px，只换颜色，开关尺寸不变；禁用、校验出错和打开时不描，三种状态的样子照旧
        "enabled:not-aria-invalid:data-[state=unchecked]:border-(--semantic-color-border-control)",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none block rounded-full bg-card transition-transform group-data-[size=default]/switch:size-4 group-data-[size=sm]/switch:size-3 group-data-[size=default]/switch:data-[state=checked]:translate-x-[calc(100%-2px)] group-data-[size=sm]/switch:data-[state=checked]:translate-x-[calc(100%-2px)] group-data-[size=default]/switch:data-[state=unchecked]:translate-x-0 group-data-[size=sm]/switch:data-[state=unchecked]:translate-x-0"
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
