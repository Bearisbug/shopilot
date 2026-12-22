"use client"

import * as React from "react"
import type { Dialog as DialogPrimitive } from "radix-ui"

import { useReturnFocus } from "@/hooks/use-return-focus"

/**
 * Dialog、Sheet、AlertDialog 共用的开合生命周期；Popover、DropdownMenu 只用其中的 useOverlayRoot。
 *
 * 退场动画（overlay-motion.tsx）播完后才卸载内容，这一小段里 open 已经是 false：调用方多半在同一次更新里清掉了
 * 「当前对象」，标题和内容会先变空或换成另一条。这里统一处理：
 * - 退场期间继续渲染最后一次打开时的内容树（OverlayBody）。它跟内容一起卸载，不另存副本；
 * - 每轮打开给 Portal 换一次 key：退场没结束就重新打开时，上一轮的遮罩和面板整棵卸载，新对象从干净状态挂载并照常自动聚焦；
 * - 正在离开的内容不接点击（见 overlay.css）也不接按键，焦点留在原处直到卸载。
 *   退场时不能提前把焦点挪走或设 inert：两者都会让输入框失焦，「失焦即校验」的表单会在退场时闪出错误提示。
 *
 * 管不到的情况：内容里的组件自己从地址栏或全局状态读「当前对象」时，关闭的瞬间它仍会变，要在页面里改成由 props 传入。
 */
type InteractOutside = NonNullable<React.ComponentProps<typeof DialogPrimitive.Content>["onInteractOutside"]>

type OverlayState = {
  open: boolean
  /** 第几轮打开，给 Portal 当 key */
  round: number
  /** 内容该不该在页面上：打开着，或者退场还没播完 */
  mounted: boolean
  /** 退场播完时调用，内容随之卸载 */
  exited: () => void
}

const OverlayContext = React.createContext<OverlayState>({ open: true, round: 0, mounted: true, exited: () => {} })

type RootProps = {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
}

/** 根：受控、非受控都收成一个 open（交回给 Radix 时一律受控），并数出这是第几轮打开 */
function useOverlayRoot({ open: openProp, defaultOpen = false, onOpenChange }: RootProps) {
  const [ownOpen, setOwnOpen] = React.useState(defaultOpen)
  const open = openProp ?? ownOpen

  const [seen, setSeen] = React.useState({ open, round: 0, leaving: false })
  let { round, leaving } = seen
  if (seen.open !== open) {
    if (open) round += 1
    leaving = !open
    setSeen({ open, round, leaving })
  }
  const exited = React.useCallback(() => setSeen((s) => (s.leaving ? { ...s, leaving: false } : s)), [])
  const mounted = open || leaving

  return {
    state: React.useMemo(() => ({ open, round, mounted, exited }), [open, round, mounted, exited]),
    onOpenChange: (next: boolean) => {
      if (openProp === undefined) setOwnOpen(next)
      onOpenChange?.(next)
    },
  }
}

/** 打开时原样返回；退场期间停在最后一次打开时的值 */
function useLastOpen<T>(open: boolean, value: T): T {
  const [last, setLast] = React.useState(value)
  if (open && last !== value) setLast(value)
  return open ? value : last
}

function swallow(event: React.SyntheticEvent) {
  event.preventDefault()
  event.stopPropagation()
}

/** 退场期间按键和由按键触发的点击都不往内容里传：连按两次回车不会把确认再提交一遍 */
const leaving = { onKeyDownCapture: swallow, onClickCapture: swallow }

/**
 * 内容：`round` 给包住遮罩和面板的 Portal 当 key，不能只给面板。Radix 给两者各套一层 Presence：
 * 新建的那层当次提交就挂载，沿用的那层要晚一次提交，只换面板的 key 会让面板在 body 里排到遮罩前面、被遮罩盖住。
 * `className` 是调用方传入的类名，退场期间不跟着变（有的页面按当前对象决定面板宽度）；
 * `props` 铺在 Radix Content 上，放在调用方 props 之后。
 * 调用方的 onCloseAutoFocus 语义不变：内容卸载后调用一次，preventDefault 表示焦点由它安排。
 */
function useOverlayContent({
  className,
  onCloseAutoFocus,
  onEscapeKeyDown,
  onInteractOutside,
}: {
  className?: string
  onCloseAutoFocus?: (event: Event) => void
  onEscapeKeyDown?: (event: KeyboardEvent) => void
  onInteractOutside?: InteractOutside
}) {
  const { open, round, mounted, exited } = React.useContext(OverlayContext)
  return {
    open,
    round,
    mounted,
    exited,
    className: useLastOpen(open, className),
    props: {
      onCloseAutoFocus: useReturnFocus({ open, round, onCloseAutoFocus }),
      // 焦点在悬浮助手的窗口里按 Esc 是收起助手，不关下面的对话框、抽屉（助手可以开在它们上面读内容）
      onEscapeKeyDown: (event: KeyboardEvent) => {
        onEscapeKeyDown?.(event)
        if (event.target instanceof Element && event.target.closest("[data-assistant] [role='dialog']")) event.preventDefault()
      },
      // 点提示条上的按钮（如「撤销」）不算点到外面，不关下面的对话框、抽屉
      onInteractOutside: ((event) => {
        onInteractOutside?.(event)
        if (event.target instanceof Element && event.target.closest("[data-sonner-toast]")) event.preventDefault()
      }) satisfies InteractOutside,
      ...(open ? undefined : leaving),
    },
  }
}

/** 放在内容里包住调用方的 children：打开时照常渲染，退场期间停在最后一次打开时的那一棵 */
function OverlayBody({ children }: { children: React.ReactNode }) {
  return useLastOpen(React.useContext(OverlayContext).open, children)
}

/**
 * 接在遮罩和面板自带的关闭按钮的 onMouseDown 上：按下时不让焦点离开当前元素。
 * 点遮罩不会让焦点掉到 body（确认框点遮罩不关闭，焦点得留在框内），按关闭也不会先触发输入框的失焦校验。
 */
function keepFocus(event: React.MouseEvent) {
  event.preventDefault()
}

export { OverlayBody, OverlayContext, keepFocus, useOverlayContent, useOverlayRoot }
