/**
 * The picture of a meal put together on the roulette, once it's on a day: what
 * is on its plate, and where the plate sits in the picture. A combo has no dish
 * row and so no photo; its picture is drawn on the phone from its foods'
 * cut-outs (src/components/comboPlate.ts) and kept there
 * (src/services/comboPhotos.ts).
 */
import type { Component, ComponentType, CookSession } from '../types'
import { comboShareText } from './comboKey'

export interface PlateFood {
  type: ComponentType
  name: string
  ingredients: string[]
}

/** The picture's size, 4:3 like every dish photo. */
export const COMBO_PHOTO = { width: 960, height: 720 }
/**
 * The plate's radius, as a share of the picture's height. Small enough that the
 * whole plate, and its shadow, shows in a box anywhere from upright-ish (9:10)
 * to 3:2 that the picture covers. Other boxes are handled by .plate-pic in
 * theme.css; keep its numbers in step.
 */
export const PLATE_RADIUS = 0.42

/** The plain colour behind the plate, which also fills whatever the picture leaves of its box. */
export const PLATE_BACKDROP = { light: '#e8dac3', dark: '#2f2219' }

/** Go up by one whenever the drawing changes, so pictures kept on phones are made again. */
const DRAWING = 1

/** The foods of a cook put together from parts, by what the parts are called now. */
export function comboFoods(
  session: Pick<CookSession, 'protein_id' | 'carb_id' | 'veg_id'>,
  byId: ReadonlyMap<string, Pick<Component, 'name' | 'ingredients'>>,
): PlateFood[] {
  const parts: [ComponentType, string | null][] = [
    ['protein', session.protein_id],
    ['carb', session.carb_id],
    ['veg', session.veg_id],
  ]
  return parts.flatMap(([type, id]) => {
    const part = id ? byId.get(id) : undefined
    return part ? [{ type, name: part.name, ingredients: part.ingredients.map((i) => i.name) }] : []
  })
}

/** What a combo's picture is kept under: the same foods share one, and another food makes another. */
export const comboPhotoKey = (foods: PlateFood[]): string =>
  [DRAWING, ...foods.map((f) => `${f.type}:${comboShareText(f.name)}`)].join('|')
