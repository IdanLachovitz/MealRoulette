import { describe, expect, it } from 'vitest'
import { matchesSearch } from './search'
import type { Ingredient } from '../types'

const ing = (name: string) => ({ name }) as Ingredient
const dish = { name: 'קציצות של סבתא', ingredients: [ing('בשר טחון'), ing('אורז')] }

describe('matchesSearch', () => {
  it('looks in the name and in the ingredients', () => {
    expect(matchesSearch(dish, 'קציצות')).toBe(true)
    expect(matchesSearch(dish, 'אורז')).toBe(true)
    expect(matchesSearch(dish, 'סבתא אורז')).toBe(true)
    expect(matchesSearch(dish, 'אורז חומוס')).toBe(false)
    expect(matchesSearch(dish, '  ')).toBe(true)
  })
})
