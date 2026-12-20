import type { Rect } from "./tour-target"
import type { Side } from "./tour-types"

export type Size = { width: number; height: number }

/**
 * Where a card goes: its top-left corner, the side of the target it ended up on, how far along
 * its facing edge the arrow sits, and whether it fitted on that side without covering the target.
 */
export type Placement = { x: number; y: number; side: Side; arrow: number; fits: boolean }

const opposite: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" }
const across: Record<Side, Side[]> = { top: ["right", "left"], bottom: ["right", "left"], left: ["bottom", "top"], right: ["bottom", "top"] }

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max))

/**
 * Puts a card of `card` size beside `target`: on `side` when it fits, else the opposite side, else
 * either of the other two, else wherever there is most room. It is centred on the target along
 * that edge, `gap` px off it, and kept `edge` px clear of the window's edges. `arrow` is measured
 * from the card's left (above or below the target) or top (beside it) and kept `inset` px from its
 * corners.
 */
export function place(target: Rect, card: Size, side: Side, viewport: Size, { gap = 12, edge = 12, inset = 18 } = {}): Placement {
  const room: Record<Side, number> = {
    top: target.y - gap - edge,
    bottom: viewport.height - (target.y + target.height) - gap - edge,
    left: target.x - gap - edge,
    right: viewport.width - (target.x + target.width) - gap - edge,
  }
  const need = (s: Side) => (s === "top" || s === "bottom" ? card.height : card.width)
  const order = [side, opposite[side], ...across[side]]
  const chosen = order.find((s) => room[s] >= need(s)) ?? order.reduce((best, s) => (room[s] - need(s) > room[best] - need(best) ? s : best))
  const fits = room[chosen] >= need(chosen)

  const midX = target.x + target.width / 2
  const midY = target.y + target.height / 2
  let x: number
  let y: number
  if (chosen === "top" || chosen === "bottom") {
    x = clamp(midX - card.width / 2, edge, viewport.width - card.width - edge)
    y = chosen === "top" ? target.y - gap - card.height : target.y + target.height + gap
    y = clamp(y, edge, viewport.height - card.height - edge)
    return { x, y, side: chosen, arrow: clamp(midX - x, inset, card.width - inset), fits }
  }
  y = clamp(midY - card.height / 2, edge, viewport.height - card.height - edge)
  x = chosen === "left" ? target.x - gap - card.width : target.x + target.width + gap
  x = clamp(x, edge, viewport.width - card.width - edge)
  return { x, y, side: chosen, arrow: clamp(midY - y, inset, card.height - inset), fits }
}
