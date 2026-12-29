/**
 * Where each food goes on the roulette's plate, which is put together from
 * one cut-out picture per food (see src/components/plateFoods.ts) instead of
 * a picture per combination: 28 pictures cover all 609 plates.
 *
 * The plate is divided like a served one: the protein on half of it, the
 * carb and the vegetable on a quarter each, side by side and none under
 * another. With two parts each gets a half; one alone gets the middle.
 * All numbers are shares of the picture's side.
 */
import foodFiles from '../db/plate-foods.json'
import type { ComponentType } from '../types'
import { comboShareText } from './comboKey'

/** How far from the middle of the plate food reaches. */
export const PLATE_ROOM = 0.44
/** Half the gap between neighbours: below zero, so their rough edges meet. */
const GAP = -0.004
/** How round a section's corners are. */
const CORNER = 0.075

/** A slice of the plate, by its two straight edges (degrees, clockwise from the right). */
export interface FoodSpot {
  type: ComponentType
  from: number
  to: number
}

/** The sections for a plate with these parts, bottom one first. */
export function plateSpots(types: ComponentType[]): FoodSpot[] {
  const has = (t: ComponentType) => types.includes(t)
  if (types.length === 1) return [{ type: types[0], from: 0, to: 360 }]
  const spots: FoodSpot[] = []
  if (has('protein')) {
    if (has('carb')) spots.push({ type: 'carb', from: has('veg') ? 0 : -90, to: 90 })
    if (has('veg')) spots.push({ type: 'veg', from: -90, to: has('carb') ? 0 : 90 })
    spots.push({ type: 'protein', from: 90, to: 270 })
  } else {
    spots.push({ type: 'carb', from: 90, to: 270 }, { type: 'veg', from: -90, to: 90 })
  }
  return spots
}

const rad = (deg: number) => (deg * Math.PI) / 180

/**
 * How far a point (from the plate's middle) is outside the section; below
 * zero inside. Asked for every point of a picture, so it makes no arrays.
 */
export function outsideSpot(spot: FoodSpot, x: number, y: number): number {
  const rim = Math.sqrt(x * x + y * y) - PLATE_ROOM
  if (spot.to - spot.from >= 360) return rim
  const a = rad(spot.from)
  const b = rad(spot.to)
  const d0 = rim + CORNER
  const d1 = x * Math.sin(a) - y * Math.cos(a) + GAP + CORNER
  const d2 = -x * Math.sin(b) + y * Math.cos(b) + GAP + CORNER
  const o0 = Math.max(0, d0)
  const o1 = Math.max(0, d1)
  const o2 = Math.max(0, d2)
  return Math.sqrt(o0 * o0 + o1 * o1 + o2 * o2) + Math.min(0, Math.max(d0, d1, d2)) - CORNER
}

/** The section's middle, from the plate's middle. */
export function spotCentre(spot: FoodSpot): { x: number; y: number } {
  const half = rad(spot.to - spot.from) / 2
  const mid = rad((spot.from + spot.to) / 2)
  const r = half >= Math.PI ? 0 : ((2 * Math.sin(half)) / (3 * half)) * PLATE_ROOM
  return { x: Math.cos(mid) * r, y: Math.sin(mid) * r }
}

/** The section's outline, in percent of the picture: where a tap means this food. */
export function spotOutline(spot: FoodSpot, steps = 24): { x: number; y: number }[] {
  const points = Array.from({ length: steps + 1 }, (_, i) => {
    const a = rad(spot.from + ((spot.to - spot.from) * i) / steps)
    return { x: +(50 + 50 * Math.cos(a)).toFixed(2), y: +(50 + 50 * Math.sin(a)).toFixed(2) }
  })
  return spot.to - spot.from >= 360 ? points : [{ x: 50, y: 50 }, ...points]
}

/** How far the section reaches from its middle in each of `steps` directions, clockwise from the right. */
export function spotReach(spot: FoodSpot, steps = 360): number[] {
  const c = spotCentre(spot)
  return Array.from({ length: steps }, (_, i) => {
    const dx = Math.cos((i / steps) * Math.PI * 2)
    const dy = Math.sin((i / steps) * Math.PI * 2)
    let lo = 0
    let hi = 1
    for (let k = 0; k < 16; k++) {
      const m = (lo + hi) / 2
      if (outsideSpot(spot, c.x + dx * m, c.y + dy * m) < 0) lo = m
      else hi = m
    }
    return lo
  })
}

/**
 * How a food fills its section:
 * - a whole piece is laid in it as it is, stretched at most by the number here;
 * - a soft or fine food is shaped to it, like mash pushed to the side;
 * - anything else is loose pieces (peas, penne, cubes), which stretching
 *   would spoil: the section is filled with them and trimmed between pieces.
 */
const PIECES: Record<string, number> = {
  'חזה עוף': 1.15,
  שניצל: 1.45,
  סלמון: 1.1,
  קבב: 1.3,
  נקניקיות: 1.35,
  'סלט בוראטה': 1,
}
const SOFT = new Set([
  'אורז לבן',
  'אורז צהוב',
  'קוסקוס',
  'אטריות אורז',
  'פולנטה',
  'פירה',
  'ברוקולי מוקפץ בשום',
  'סלט קייסר',
  "קרפצ'יו סלק",
  'סלט חסה ברוטב ירוק',
  "בוק צ'וי מוקפץ",
])
export type FoodKind = { kind: 'piece'; stretch: number } | { kind: 'soft' } | { kind: 'loose' }

export function foodKind(name: string, width: number, height: number): FoodKind {
  const food = comboShareText(name)
  if (Object.hasOwn(PIECES, food)) return { kind: 'piece', stretch: PIECES[food] }
  if (SOFT.has(food)) return { kind: 'soft' }
  // A food the household added: a long one is a piece (a fillet, a skewer).
  if (Math.max(width / height, height / width) > 1.35) return { kind: 'piece', stretch: 1.1 }
  return { kind: 'loose' }
}

/** The size a whole piece is drawn at: as big as its section takes. */
export function fitPiece(width: number, height: number, stretch: number, spot: FoodSpot): { w: number; h: number } {
  const span = spot.to - spot.from
  const [bw, bh] = span >= 360 ? [0.68, 0.68] : span >= 180 ? [0.44, 0.7] : [0.41, 0.41]
  const scale = Math.min(bw / width, bh / height)
  const w = width * scale
  const h = height * scale
  // Alone on the plate there's nothing to stretch for.
  const most = span >= 360 ? 1 : stretch
  return { w: Math.min(bw, w * most), h: Math.min(bh, h * most) }
}

/** Where round heaps of loose pieces go to cover a section, bottom one first: middle and width. */
export function loosePatches(spot: FoodSpot): { x: number; y: number; size: number; turn: number }[] {
  const span = spot.to - spot.from
  if (span >= 360) return [{ x: 0, y: 0, size: 0.84, turn: 0 }]
  const patch = (deg: number, turn: number) => {
    const r = PLATE_ROOM * 0.68
    return { x: Math.cos(rad(deg)) * r, y: Math.sin(rad(deg)) * r, size: 0.6, turn }
  }
  const mid = (spot.from + spot.to) / 2
  return span >= 180 ? [patch(mid, 90), patch(mid - 45, 0), patch(mid + 45, 180)] : [patch(mid, 0)]
}

/** The bundled cut-out of a starter food, or null for one the household added. */
export function bundledFoodFile(name: string): string | null {
  const file = new Map(Object.entries(foodFiles)).get(comboShareText(name))
  return file ? `plate-foods/${file}.webp` : null
}
