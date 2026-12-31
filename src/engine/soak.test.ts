import { expect, it } from 'vitest'
import recipes from '../db/seed-recipes.json'
import { soaksOvernight } from './soak'
import type { DishRecipe } from '../types'

it('finds the starter recipes that begin the night before, and only them', () => {
  const found = Object.entries(recipes as Record<string, DishRecipe>)
    .filter(([, r]) => soaksOvernight(r))
    .map(([name]) => name)
  expect(found.sort()).toEqual(['חמין', 'טבחה שעועית'])
  expect(soaksOvernight(null)).toBe(false)
})
