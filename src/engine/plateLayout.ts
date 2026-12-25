/**
 * Where each food goes on the roulette's plate, which is put together from
 * one cut-out picture per food (see src/components/plateFoods.ts) instead of
 * a picture per combination: 28 pictures cover all 609 plates.
 *
 * The carb is the wide bed underneath, the vegetable lies on it at the back
 * and the protein in front, on top. Whatever is missing, the rest moves in
 * toward the middle. All numbers are shares of the picture's side, and every
 * food keeps inside the circle Plate3D has room for (PLATE_ROOM).
 */
import foodFiles from '../db/plate-foods.json'
import type { ComponentType } from '../types'
import { comboShareText } from './comboKey'

export interface FoodSpot {
  type: ComponentType
  /** Centre. */
  x: number
  y: number
  /** Across, for a round food; a long one is as big in area (see fitFood). */
  size: number
}

/** How far from the middle food may reach. */
export const PLATE_ROOM = 0.46

const SPOTS: Record<string, FoodSpot[]> = {
  'protein+carb+veg': [
    { type: 'carb', x: 0.5, y: 0.5, size: 0.8 },
    { type: 'veg', x: 0.64, y: 0.36, size: 0.47 },
    { type: 'protein', x: 0.4, y: 0.59, size: 0.5 },
  ],
  'protein+carb': [
    { type: 'carb', x: 0.5, y: 0.5, size: 0.8 },
    { type: 'protein', x: 0.48, y: 0.53, size: 0.54 },
  ],
  'carb+veg': [
    { type: 'carb', x: 0.5, y: 0.5, size: 0.8 },
    { type: 'veg', x: 0.58, y: 0.44, size: 0.52 },
  ],
  'protein+veg': [
    { type: 'veg', x: 0.67, y: 0.41, size: 0.5 },
    { type: 'protein', x: 0.35, y: 0.57, size: 0.52 },
  ],
  protein: [{ type: 'protein', x: 0.5, y: 0.5, size: 0.64 }],
  carb: [{ type: 'carb', x: 0.5, y: 0.5, size: 0.76 }],
  veg: [{ type: 'veg', x: 0.5, y: 0.5, size: 0.72 }],
}

/** The spots for a plate with these parts, bottom one first. */
export function plateSpots(types: ComponentType[]): FoodSpot[] {
  const key = (['protein', 'carb', 'veg'] as ComponentType[]).filter((t) => types.includes(t)).join('+')
  return SPOTS[key] ?? []
}

/** The drawn width and height: the spot's area, but never much longer than the spot. */
export function fitFood(width: number, height: number, size: number): { w: number; h: number } {
  const scale = size * Math.min(1.1 / Math.max(width, height), 1 / Math.sqrt(width * height))
  return { w: width * scale, h: height * scale }
}

/** The bundled cut-out of a starter food, or null for one the household added. */
export function bundledFoodFile(name: string): string | null {
  const file = new Map(Object.entries(foodFiles)).get(comboShareText(name))
  return file ? `plate-foods/${file}.webp` : null
}
