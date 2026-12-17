import { describe, expect, it } from 'vitest'
import { withAutoMain } from './mains'
import type { Ingredient } from '../types'

const ing = (name: string, extra: Partial<Ingredient> = {}): Ingredient => ({
  name,
  quantity: null,
  unit: null,
  is_scalable: true,
  aisle: 'אחר',
  ...extra,
})

describe('withAutoMain', () => {
  it('keeps marks that are already there', () => {
    const list = [ing('בצל'), ing('אורז', { is_main: true })]
    expect(withAutoMain(list)).toBe(list)
  })

  it('marks the first protein when nothing is marked', () => {
    const out = withAutoMain([ing('בצל'), ing('חזה עוף'), ing('אורז')])
    expect(out.map((i) => !!i.is_main)).toEqual([false, true, false])
  })

  it('falls back to the first named ingredient', () => {
    const out = withAutoMain([ing(''), ing('אורז'), ing('בצל')])
    expect(out.map((i) => !!i.is_main)).toEqual([false, true, false])
  })

  it('leaves an empty list alone', () => {
    expect(withAutoMain([])).toEqual([])
  })
})
