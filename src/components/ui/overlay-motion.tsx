"use client"

import { animate } from "motion/mini"
import { Slot } from "radix-ui"
import * as React from "react"
import { dsTiming } from "@/lib/ds-config"
import { MOTION } from "@/lib/motion"

/** 看不见时的位置：进场从 from 来，退场往 to 去 */
const KINDS = {
  /** 遮罩 */
  fade: { from: "none", to: "none", enter: MOTION.enter, exit: MOTION.exit },
  /** 弹窗、确认框：下方 4px、97% 大小 */
  dialog: { from: "translateY(4px) scale(0.97)", to: "translateY(4px) scale(0.97)", enter: MOTION.enter, exit: MOTION.exit },
  /** 抽屉：从所在的一侧进、往同一侧出 */
  "sheet-right": { from: "translateX(2.5rem)", to: "translateX(2.5rem)", enter: MOTION.enter, exit: MOTION.exit },
  "sheet-left": { from: "translateX(-2.5rem)", to: "translateX(-2.5rem)", enter: MOTION.enter, exit: MOTION.exit },
  "sheet-top": { from: "translateY(-2.5rem)", to: "translateY(-2.5rem)", enter: MOTION.enter, exit: MOTION.exit },
  "sheet-bottom": { from: "translateY(2.5rem)", to: "translateY(2.5rem)", enter: MOTION.enter, exit: MOTION.exit },
  /** 菜单、气泡、提示、下拉选择：从贴着触发器的那条边长出来，收回同一处；--ui-pop-* 按弹出方向由 overlay.css 给 */
  pop: { from: "translate(var(--ui-pop-x, 0px), var(--ui-pop-y, 0px)) scale(var(--ui-pop-scale, 0.96))", to: "scale(0.96)", enter: MOTION.pop, exit: MOTION.popExit },
} as const

/**
 * 浮层开合动画，由 Motion 播放。包在 Radix 的 Overlay、Content 外面，放在 Portal 里面。
 *
 * 浮层自己的样式就是终态，动画只叠在上面，播完即清掉：动画播不了时浮层照常可见、照常卸载。
 * 退场播完（或不播）时调用 onExited，由调用方卸载。退场期间不给内容加 inert、不挪焦点（见 overlay-lifecycle）。
 * 中途反向时从当前位置接着走；减少动态效果时只淡入淡出；相邻提示连续切换（instant-open）直接出现
 */
function OverlayMotion({
  kind,
  open = true,
  animated = true,
  onExited,
  children,
}: {
  kind: keyof typeof KINDS
  open?: boolean
  animated?: boolean
  onExited?: () => void
  children: React.ReactElement
}) {
  // 面板可能晚于这个组件挂载（下拉选择的 Portal 常驻，打开时才有面板），所以存成 state，换了面板就重新播
  const [el, setEl] = React.useState<HTMLElement | null>(null)
  const attach = React.useCallback((node: HTMLElement | null) => void (node && setEl(node)), [])
  const exited = React.useEffectEvent(() => onExited?.())

  React.useLayoutEffect(() => {
    if (!el?.isConnected || !animated || el.dataset.state === "instant-open") {
      if (!open) exited()
      return
    }
    const { from, to, enter, exit } = KINDS[kind]
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const animation = open
      ? animate(el, still ? { opacity: [0, 1] } : { opacity: [0, 1], transform: [from, "none"] }, dsTiming(el, enter))
      : animate(el, still ? { opacity: 0 } : { opacity: 0, transform: to }, exit)
    animation.finished.then(() => {
      if (open) {
        el.style.removeProperty("opacity")
        el.style.removeProperty("transform")
      } else exited()
    })
    return () => animation.stop()
  }, [el, open, animated, kind])

  return <Slot.Root ref={attach}>{children}</Slot.Root>
}

export { OverlayMotion }
