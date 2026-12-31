import { describe, expect, it } from 'vitest'
import { COMBO_PHOTO, comboFoods, comboPhotoKey, PLATE_BACKDROP, PLATE_RADIUS } from './comboPhoto'
// @ts-expect-error The app has no Node types, and vitest gives any .css import as empty.
import { readFileSync } from 'node:fs'

const part = (name: string, ingredients: string[] = []) => ({
  name,
  ingredients: ingredients.map((i) => ({ name: i, quantity: 1, unit: 'יחידה', aisle: 'אחר', is_scalable: true }) as never),
})
const parts = new Map([
  ['p', part('שניצל', ['חזה עוף'])],
  ['c', part('פירה')],
  ['c2', part('קוסקוס')],
  ['v', part('סלט קייסר')],
])
const cook = (protein_id: string | null, carb_id: string | null, veg_id: string | null) =>
  comboFoods({ protein_id, carb_id, veg_id }, parts)

describe('the foods of a roulette meal', () => {
  it('are its parts, by kind, without the ones it has none of or that are gone', () => {
    expect(cook('p', 'c', 'v').map((f) => [f.type, f.name])).toEqual([
      ['protein', 'שניצל'],
      ['carb', 'פירה'],
      ['veg', 'סלט קייסר'],
    ])
    expect(cook('p', null, 'gone').map((f) => f.name)).toEqual(['שניצל'])
    expect(cook('p', null, null)[0].ingredients).toEqual(['חזה עוף'])
  })

  it('make another picture when one is changed or renamed, and the same one otherwise', () => {
    const key = comboPhotoKey(cook('p', 'c', 'v'))
    expect(comboPhotoKey(cook('p', 'c', 'v'))).toBe(key)
    expect(comboPhotoKey(cook('p', 'c2', 'v'))).not.toBe(key)
    expect(comboPhotoKey(cook('p', 'c', null))).not.toBe(key)
    const renamed = new Map(parts).set('p', part('סלמון'))
    expect(comboPhotoKey(comboFoods({ protein_id: 'p', carb_id: 'c', veg_id: 'v' }, renamed))).not.toBe(key)
  })
})

describe('the plate in its picture', () => {
  it('is whole in every box the picture fills (.plate-pic)', () => {
    const css: string = readFileSync('src/styles/theme.css', 'utf8')
    const [, a, b, c, d] = /@container \(min-aspect-ratio: (\d+)\/(\d+)\) and \(max-aspect-ratio: (\d+)\/(\d+)\)/.exec(css)!
    const ratio = COMBO_PHOTO.width / COMBO_PHOTO.height
    // Shares of the picture's height that still show, in the narrowest and the widest box.
    expect(+a / +b).toBeGreaterThan(PLATE_RADIUS * 2)
    expect(ratio / (+c / +d)).toBeGreaterThan(PLATE_RADIUS * 2)
    // A taller box: the picture's height, in widths of the box.
    const tall = +/height: (\d+)cqw/.exec(css)![1] / 100
    expect(tall * PLATE_RADIUS * 2).toBeLessThan(1)
  })

  it('has a background of its own in light and dark', () => {
    expect(PLATE_BACKDROP.light).not.toBe(PLATE_BACKDROP.dark)
  })
})
