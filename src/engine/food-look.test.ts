import { describe, expect, it } from 'vitest'
import { foodLook } from './food-look'
import seed from '../db/seed-data.json'
import type { ComponentType } from '../types'

describe('foodLook', () => {
  it('draws the specific thing before the general one', () => {
    // "אטריות אורז" has "אורז" in it, and is still noodles.
    expect(foodLook('אטריות אורז', 'carb').shape).toBe('noodles')
    expect(foodLook('אורז צהוב', 'carb').base).not.toBe(foodLook('אורז לבן', 'carb').base)
    expect(foodLook('סלט קייסר', 'veg').garnish).toBe('croutons')
    expect(foodLook('סלט מלפפון, עגבנייה ובצל סגול', 'veg').shape).toBe('chopped')
    expect(foodLook('קוביות בשר', 'protein').shape).toBe('cubes')
    expect(foodLook('בשר טחון', 'protein').shape).toBe('crumbs')
  })

  it('puts green beans and peas in their red sauce', () => {
    expect(foodLook('שעועית ירוקה ברוטב אדום', 'veg')).toMatchObject({ shape: 'sticks', sauce: '#c23b2a' })
    expect(foodLook('אפונה ברוטב אדום', 'veg')).toMatchObject({ shape: 'peas', sauce: '#c23b2a' })
  })

  it('falls back to something typical of the type for an unknown name', () => {
    expect(foodLook('משהו שהמשתמש הוסיף', 'protein').shape).toBe('cubes')
    expect(foodLook('משהו שהמשתמש הוסיף', 'carb').shape).toBe('grains')
    expect(foodLook('משהו שהמשתמש הוסיף', 'veg').shape).toBe('leaves')
  })

  it('gives the starter library enough variety to tell the parts apart', () => {
    const components = (seed as { components: { name: string; type: ComponentType }[] }).components
    const shapes = new Set(components.map((c) => foodLook(c.name, c.type).shape))
    expect(shapes.size).toBeGreaterThanOrEqual(12)
  })
})
