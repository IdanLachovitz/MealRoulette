/**
 * How the sliding pill (bottom bar, day strip, GlassSegmented) moves to its next
 * place. Its curve, --ease-liquid, runs past the target and comes back, which is
 * the bounce. On the way to the first or last choice there is nothing past the
 * target but the end of the bar, so the pill stuck out of it. Here is where it's
 * decided whether a move has the room to bounce.
 *
 * Pure, so the rule is unit-tested without a browser.
 */
export interface PillBox {
  offset: number
  width: number
}

/** How far past its target --ease-liquid goes, as a share of the way. Goes with the curve in theme.css. */
export const LIQUID_OVERSHOOT = 0.1
/** nav-pill-settle widens the pill by a tenth, half of it on each side. */
const SETTLE_SPREAD = 0.05
/** Boxes are measured in whole pixels, so ends that should meet can be off by a bit. */
const SLACK = 0.5

export interface PillMove {
  /** No room to bounce: slide there and stop. */
  flat: boolean
  /** The end of the bar the pill rests against, which the squash on landing must not cross. */
  edge: 'left' | 'right' | null
}

export function pillMove(from: PillBox | null, to: PillBox, items: PillBox[]): PillMove {
  const min = Math.min(...items.map((i) => i.offset))
  const max = Math.max(...items.map((i) => i.offset + i.width))
  const left = to.offset
  const right = to.offset + to.width
  const edge = left <= min + SLACK ? 'left' : right >= max - SLACK ? 'right' : null
  if (!from) return { flat: false, edge }

  // The place and the width move on the same curve, so each side of the pill
  // goes past its own target by the same share of its own way.
  const pastLeft = left + (left - from.offset) * LIQUID_OVERSHOOT
  const pastRight = right + (right - from.offset - from.width) * LIQUID_OVERSHOOT
  // Resting at an end, the pill only widens inwards (see `edge`).
  const spread = edge ? 0 : to.width * SETTLE_SPREAD
  const flat = pastLeft - spread < min - SLACK || pastRight + spread > max + SLACK
  return { flat, edge }
}
