"use client"

import * as React from "react"

type Box = { x: number; y: number; w: number; h: number }

/** 跨挂载记住的选中项位置：导航随换页整个重新挂载时（商户设置每个分组页各自渲染导航），新导航从旧导航卸载时的位置滑过来 */
const remembered = new Map<string, { box: Box; at: number }>()
/** 卸载后多久之内挂载的才算接着上一个：同一次换页里先卸后挂；隔了一阵再回来不滑 */
const HANDOFF_MS = 1000

const SIDES = ["Top", "Right", "Bottom", "Left"] as const

function boxOf(el: Element, container: HTMLElement): Box {
  const r = el.getBoundingClientRect()
  const c = container.getBoundingClientRect()
  return {
    x: r.left - c.left - container.clientLeft + container.scrollLeft,
    y: r.top - c.top - container.clientTop + container.scrollTop,
    w: r.width,
    h: r.height,
  }
}

const same = (a: Box, b: Box) => Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.w - b.w) < 1 && Math.abs(a.h - b.h) < 1

const painted = (color: string) => color !== "transparent" && !/(,|\/)\s*0\)$/.test(color)

/** 唯一一个看得见的选中项；没有、不止一个（多选）或被隐藏时不滑 */
function activeIn(container: HTMLElement, selector: string): HTMLElement | null {
  const all = container.querySelectorAll<HTMLElement>(selector)
  return all.length === 1 && all[0].getClientRects().length > 0 ? all[0] : null
}

function copyBorders(from: CSSStyleDeclaration, to: CSSStyleDeclaration) {
  for (const side of SIDES) {
    to.setProperty(`border-${side.toLowerCase()}`, `${from[`border${side}Width`]} ${from[`border${side}Style`]} ${from[`border${side}Color`]}`)
  }
}

/** 照新选中项的选中态画一块标记：底色、阴影、圆角、边线，以及 ::before 画的下划线 */
function drawMarker(el: HTMLElement, at: Box): HTMLSpanElement {
  el.setAttribute("data-marker-measure", "")
  const cs = getComputedStyle(el)
  const before = getComputedStyle(el, "::before")
  const ghost = document.createElement("span")
  ghost.setAttribute("aria-hidden", "true")
  ghost.setAttribute("data-marker-ghost", "")
  Object.assign(ghost.style, {
    position: "absolute",
    left: `${at.x}px`,
    top: `${at.y}px`,
    width: `${at.w}px`,
    height: `${at.h}px`,
    boxSizing: "border-box",
    pointerEvents: "none",
    transformOrigin: "0 0",
    backgroundColor: cs.backgroundColor,
    boxShadow: cs.boxShadow,
    borderRadius: cs.borderRadius,
  })
  copyBorders(cs, ghost.style)
  const line = before.content !== "none" && before.content !== "normal" && Number(before.opacity) > 0 && before.visibility !== "hidden"
  if (line && (painted(before.backgroundColor) || parseFloat(before.borderBottomWidth) > 0)) {
    const part = document.createElement("span")
    Object.assign(part.style, {
      position: "absolute",
      left: before.left,
      top: before.top,
      width: before.width,
      height: before.height,
      boxSizing: "border-box",
      backgroundColor: before.backgroundColor,
      borderRadius: before.borderRadius,
    })
    copyBorders(before, part.style)
    ghost.append(part)
  }
  el.removeAttribute("data-marker-measure")
  return ghost
}

function motionToken(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

/** 时长 token 转成毫秒：构建时 220ms 会被压成 .22s */
function durationMs(value: string, fallback: number) {
  const n = parseFloat(value)
  if (Number.isNaN(n)) return fallback
  return value.endsWith("ms") ? n : value.endsWith("s") ? n * 1000 : fallback
}

/**
 * 选中标记滑过去（底栏、分组条、页签、分段控件共用）：容器里的选中项换了时，照新选中项的选中态画一块临时标记，
 * 从原选中项的位置用 transform 滑到新位置（--motion-duration-move、--motion-ease-move），到位后移除，新选中项自己的样式接上。
 * 中途再换，从标记当前所在的位置接着滑。减少动态效果、两项有一项看不见时直接切换。
 * 不改选中项本身的结构和样式：选中态照旧由各组件的 aria-current、data-state 决定。
 *
 * @param selector 容器里选中项的选择器，如 `[role=tab][data-state=active]`、`a[aria-current]`；null 时不滑
 * @param persist 容器会随换页重新挂载时给一个键，新容器从上一个容器记下的位置滑过来
 */
export function useMarkerSlide<T extends HTMLElement>(selector: string | null, persist?: string): React.RefCallback<T> {
  return React.useCallback(
    (container: T | null) => {
      if (!container || !selector) return
      if (getComputedStyle(container).position === "static") container.style.position = "relative"
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)")
      let active = activeIn(container, selector)
      let last = active ? boxOf(active, container) : null
      let running: { ghost: HTMLElement; el: HTMLElement; animation: Animation } | null = null

      const settle = () => {
        if (!running) return
        running.ghost.remove()
        running.el.removeAttribute("data-marker-hold")
        running = null
      }

      const slide = (from: Box, el: HTMLElement) => {
        const to = boxOf(el, container)
        if (running) {
          from = boxOf(running.ghost, container)
          running.animation.cancel()
          settle()
        }
        if (reduce.matches || same(from, to) || to.w === 0 || to.h === 0) return
        const ghost = drawMarker(el, to)
        container.prepend(ghost)
        el.setAttribute("data-marker-hold", "")
        const animation = ghost.animate(
          [
            { transform: `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${from.w / to.w}, ${from.h / to.h})` },
            { transform: "none" },
          ],
          { duration: durationMs(motionToken("--motion-duration-move"), 220), easing: motionToken("--motion-ease-move") || "ease-in-out" },
        )
        running = { ghost, el, animation }
        animation.finished.then(settle, () => {})
      }

      const handoff = persist ? remembered.get(persist) : undefined
      if (active && handoff && performance.now() - handoff.at < HANDOFF_MS) slide(handoff.box, active)

      const observer = new MutationObserver(() => {
        const next = activeIn(container, selector)
        if (next !== active) {
          const prev = active
          const from = prev?.isConnected && prev.getClientRects().length ? boxOf(prev, container) : last
          if (next && from) {
            container.setAttribute("data-marker-moved", "")
            slide(from, next)
          }
          active = next
        }
        if (next) last = boxOf(next, container)
      })
      observer.observe(container, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-current", "data-state"] })
      // 换了布局（桌面、手机切换让选中项从隐藏变为显示）时重新量一次，下一次切换才有起点
      const resized = new ResizeObserver(() => {
        if (running) return
        active = activeIn(container, selector)
        if (active) last = boxOf(active, container)
      })
      resized.observe(container)

      return () => {
        observer.disconnect()
        resized.disconnect()
        // 卸载时容器可能已经离开文档、量不出位置，这时用最后一次记下的
        const at = running && container.isConnected ? boxOf(running.ghost, container) : last
        if (persist && at) remembered.set(persist, { box: at, at: performance.now() })
        running?.animation.cancel()
        settle()
      }
    },
    [selector, persist],
  )
}

function assignRef<T>(ref: React.Ref<T> | undefined, value: T | null): (() => void) | void {
  if (typeof ref === "function") return ref(value)
  if (ref) ref.current = value
}

/** 组件自己要量容器、调用方也传了 ref 时合成一个 ref 回调 */
export function useMergedRef<T>(outer: React.Ref<T> | undefined, own: React.RefCallback<T>): React.RefCallback<T> {
  return React.useCallback(
    (el: T | null) => {
      const undo = own(el)
      const undoOuter = assignRef(outer, el)
      return () => {
        undo?.()
        if (undoOuter) undoOuter()
        else assignRef(outer, null)
      }
    },
    [outer, own],
  )
}
