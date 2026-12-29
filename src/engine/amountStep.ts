import type { Unit } from '../types'

/** How much one press of + or − changes an amount: what a cook would, in that unit. */
function stepFor(unit: Unit | null, quantity: number): number {
  if (unit === 'גרם' || unit === 'מ"ל') return quantity < 50 ? 10 : 50
  if (unit === 'ק"ג' || unit === 'ליטר' || unit === 'כוס') return 0.5
  return 1
}

/**
 * The amount after a press of + (1) or − (-1) in the ingredients editor. It
 * lands on whole steps, so 120 grams goes to 150 and not to 170. Below the
 * smallest step there is no amount at all (null), as with salt: "0 onions"
 * isn't something to buy.
 */
export function stepAmount(quantity: number | null, unit: Unit | null, dir: 1 | -1): number | null {
  const from = quantity ?? 0
  // From exactly 50 grams down is 40, not nothing: the step is the one below it.
  const step = stepFor(unit, dir < 0 ? from - 0.001 : from)
  const steps = dir > 0 ? Math.floor(from / step + 1e-6) + 1 : Math.ceil(from / step - 1e-6) - 1
  const next = Math.round(steps * step * 100) / 100
  return next > 0 ? next : null
}
