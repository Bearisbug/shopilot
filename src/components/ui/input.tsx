import * as React from "react"
import { cn } from "@/lib/utils"

const SINGLE_LINE_TEXT_TYPES = new Set(["text", "search", "email", "url", "tel"])

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "state-layer focus-ring h-9 w-full min-w-0 rounded-md border border-(--aui-border-strong) shadow-field bg-card px-2.5 py-1 text-base transition-colors file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed aria-invalid:border-destructive md:text-sm",
        // 浏览器只在失焦时画省略号，聚焦后照常滚动编辑
        (!type || SINGLE_LINE_TEXT_TYPES.has(type)) && "text-ellipsis",
        className
      )}
      {...props}
    />
  )
}

export { Input }
