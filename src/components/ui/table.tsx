"use client"

import * as React from "react"
import { cn } from "@/lib/utils"

/**
 * 表格横向溢出的两个状态：scrollable 是内容比容器宽；more 是右侧还有列，右缘渐隐提示还能滚（RESP-016），滚到头去掉。
 * 滚到头时 more 变回 false 而 scrollable 不变，判断「能不能滚」只看 scrollable
 */
function useOverflow(ref: React.RefObject<HTMLDivElement | null>) {
  const [more, setMore] = React.useState(false)
  const [scrollable, setScrollable] = React.useState(false)
  React.useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => {
      setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 1)
      setScrollable(el.clientWidth < el.scrollWidth - 1)
    }
    update()
    el.addEventListener("scroll", update, { passive: true })
    const ro = new ResizeObserver(update)
    ro.observe(el)
    if (el.firstElementChild) ro.observe(el.firstElementChild)
    return () => {
      el.removeEventListener("scroll", update)
      ro.disconnect()
    }
  }, [ref])
  return { more, scrollable }
}

/**
 * stickyHead：长表的表头吸顶。表格放得下时容器不做横向滚动（overflow-x: clip，不成为滚动容器），表头才能吸在页面的主滚动上，
 * 停在页面吸顶页头的下面（--sticky-top 由 PageScroll 量出，没有吸顶页头时是 0）；放不下要横滚时照旧横滚、不吸顶。
 * 表格到页面主滚动之间的祖先不能有 overflow: hidden / auto（卡片要裁圆角用 overflow-clip），表头的底色是卡片色。
 * scrollLabel：表格里没有链接、按钮等可聚焦内容时传。横向溢出时容器自己进 Tab 序列并带这个名字，
 * 键盘聚焦后用方向键横滚（A11Y-018）；放得下时不占 Tab 停靠点。表格里有可聚焦内容时不要传。
 */
function Table({ className, scrollLabel, stickyHead, ...props }: React.ComponentProps<"table"> & { scrollLabel?: string; stickyHead?: boolean }) {
  const ref = React.useRef<HTMLDivElement>(null)
  const { more, scrollable } = useOverflow(ref)
  const region = !!scrollLabel && scrollable
  const pinned = !!stickyHead && !scrollable
  return (
    <div
      ref={ref}
      data-slot="table-container"
      data-hscroll="intended"
      data-overflow-end={more || undefined}
      role={region ? "region" : undefined}
      aria-label={region ? scrollLabel : undefined}
      tabIndex={region ? 0 : undefined}
      className={cn(
        "relative w-full [scrollbar-color:var(--semantic-color-border-control)_transparent] [scrollbar-width:thin] data-[overflow-end]:[mask-image:linear-gradient(to_right,#000_calc(100%-2.5rem),transparent)]",
        pinned ? "overflow-x-clip" : "overflow-x-auto",
        // 焦点环内缩，不被祖先的 overflow 裁掉；遮罩会连焦点环一起裁（A11Y-045），键盘聚焦期间去掉右缘渐隐
        region && "focus-ring focus-visible:-outline-offset-2 data-[overflow-end]:focus-visible:[mask-image:none]"
      )}
    >
      <table
        data-slot="table"
        className={cn(
          "w-full caption-bottom text-sm",
          // 吸顶的表头自己带底色和底线（合并边框的表格里，行的边线不跟着吸顶的格子走）
          pinned && "[&_thead_th]:sticky [&_thead_th]:top-(--sticky-top,0px) [&_thead_th]:z-11 [&_thead_th]:bg-card [&_thead_th]:shadow-[inset_0_calc(var(--semantic-layout-hairline)*-1)_0_var(--border)] [&_thead_tr]:border-b-0",
          className
        )}
        {...props}
      />
    </div>
  )
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      className={cn("[&_tr]:border-b [&_tr]:border-line", className)}
      {...props}
    />
  )
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  )
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "border-t bg-muted font-medium [&>tr]:last:border-b-0",
        className
      )}
      {...props}
    />
  )
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "border-b border-line-faint data-[state=selected]:bg-accent",
        className
      )}
      {...props}
    />
  )
}

/** numeric：数字列（数量、金额、比率、时长），表头和单元格一起右对齐、用等宽数字，小数位在调用处统一 */
function TableHead({ className, numeric, ...props }: React.ComponentProps<"th"> & { numeric?: boolean }) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "h-9 px-2 text-left align-middle text-xs font-medium whitespace-nowrap text-muted-foreground [&:has([role=checkbox])]:pr-0",
        numeric && "text-right tabular-nums",
        className
      )}
      {...props}
    />
  )
}

function TableCell({ className, numeric, ...props }: React.ComponentProps<"td"> & { numeric?: boolean }) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "px-2 py-2.5 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0",
        numeric && "text-right tabular-nums",
        className
      )}
      {...props}
    />
  )
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("mt-4 text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
}
