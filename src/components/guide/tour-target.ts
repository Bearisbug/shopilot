"use client"

import * as React from "react"

export type Rect = { x: number; y: number; width: number; height: number }

/**
 * The first element matching `selector` that is drawn, so a phone layout and a desktop layout can
 * each carry the same data-tour name and the one on screen wins.
 */
export function findTarget(selector: string): HTMLElement | null {
  let elements: NodeListOf<HTMLElement>
  try {
    elements = document.querySelectorAll<HTMLElement>(selector)
  } catch {
    // Not a valid selector: treated as an element that is not there.
    return null
  }
  for (const el of elements) {
    if (el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden") return el
  }
  return null
}

export const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches

const rectOf = (el: Element): Rect => {
  const r = el.getBoundingClientRect()
  return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }
}

const sameRect = (a: Rect | null, b: Rect | null) =>
  a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height)

/** Whether the element sits wholly inside the window, `margin` px clear of its edges. */
function inView(el: Element, margin: number) {
  const r = el.getBoundingClientRect()
  return r.top >= margin && r.left >= margin && r.bottom <= window.innerHeight - margin && r.right <= window.innerWidth - margin
}

/** Scrolls the element to the middle of its scroll area and resolves once it stops. */
async function scrollToMiddle(el: Element) {
  const result = el.scrollIntoView({ block: "center", inline: "nearest", behavior: reducedMotion() ? "instant" : "smooth" }) as unknown
  // Newer browsers return a promise that settles when the scroll ends or is cut short.
  if (result instanceof Promise) {
    await result
    return
  }
  await new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer)
      document.removeEventListener("scrollend", done, true)
      resolve()
    }
    const timer = setTimeout(done, 600)
    document.addEventListener("scrollend", done, true)
  })
}

export type TargetStatus = "none" | "searching" | "found" | "missing"

/**
 * The element for `selector` and its box in the window, kept current every frame while it is in
 * use (scrolling, resizing and layout changes all move it). The element is looked for until it
 * appears or `wait` ms pass, then scrolled to the middle of its scroll area when `scroll` is set
 * and it is not already in view. `status` is `none` without a selector and `missing` when the
 * element never appeared.
 */
export function useTarget(selector: string | undefined, { scroll = false, wait = 8000 }: { scroll?: boolean; wait?: number } = {}) {
  const [found, setFound] = React.useState<{ selector: string; element: HTMLElement } | null>(null)
  const [missing, setMissing] = React.useState<string | null>(null)
  const [rect, setRect] = React.useState<Rect | null>(null)

  // A new selector starts from nothing found.
  const [looking, setLooking] = React.useState(selector)
  if (looking !== selector) {
    setLooking(selector)
    setFound(null)
    setMissing(null)
    setRect(null)
  }

  // Look for the element, waiting for it to be added, then bring it into view.
  React.useEffect(() => {
    if (!selector) return
    let live = true
    let observer: MutationObserver | null = null
    let timer = 0
    const settle = async (element: HTMLElement) => {
      observer?.disconnect()
      clearTimeout(timer)
      if (scroll && !inView(element, 16)) await scrollToMiddle(element)
      if (live) setFound({ selector, element })
    }
    const now = findTarget(selector)
    if (now) void settle(now)
    else {
      observer = new MutationObserver(() => {
        const el = findTarget(selector)
        if (el) void settle(el)
      })
      observer.observe(document.body, { subtree: true, childList: true, attributes: true })
      timer = window.setTimeout(() => {
        observer?.disconnect()
        if (live) setMissing(selector)
      }, wait)
    }
    return () => {
      live = false
      observer?.disconnect()
      clearTimeout(timer)
    }
  }, [selector, scroll, wait])

  // Follow its box every frame: cheaper and surer than listening for every way a page can move.
  // An element that leaves the page is looked for again under the same selector.
  const element = found && found.selector === selector ? found.element : null
  React.useEffect(() => {
    if (!element) return
    let frame = 0
    let last: Rect | null = null
    const tick = () => {
      const el = element.isConnected ? element : selector ? findTarget(selector) : null
      const next = el ? rectOf(el) : null
      if (!sameRect(next, last)) {
        last = next
        setRect(next)
      }
      frame = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [element, selector])

  const status: TargetStatus = !selector ? "none" : element && rect ? "found" : missing === selector ? "missing" : "searching"
  return { element, rect: status === "found" ? rect : null, status }
}

/** The window's size, kept current. */
export function useViewport() {
  const [size, setSize] = React.useState({ width: 0, height: 0 })
  React.useEffect(() => {
    const read = () => setSize({ width: window.innerWidth, height: window.innerHeight })
    read()
    window.addEventListener("resize", read)
    return () => window.removeEventListener("resize", read)
  }, [])
  return size
}
