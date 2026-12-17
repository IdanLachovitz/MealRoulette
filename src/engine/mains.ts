import type { Ingredient } from '../types'
import { classifyIngredient } from './ingredient-art'

/**
 * Makes sure a dish has a main ingredient (Ingredient.is_main), now that the
 * dish editor no longer shows the "מצרך עיקרי" toggle. The fridge only
 * suggests a dish when one of its mains is on hand (engine/fridge.ts), and
 * variety compares main proteins, so a dish with none would quietly drop
 * out of both. Marks set before (the seed's, the AI's) are kept as they
 * are; with none, the first meat, poultry or fish becomes the main, or else
 * the first named ingredient.
 */
export function withAutoMain(ingredients: Ingredient[]): Ingredient[] {
  if (ingredients.some((ing) => ing.is_main)) return ingredients
  const named = ingredients.map((ing, i) => ({ ing, i })).filter(({ ing }) => ing.name.trim())
  if (named.length === 0) return ingredients
  const protein = named.find(({ ing }) => ['meat', 'poultry', 'fish'].includes(classifyIngredient(ing.name, ing.aisle)))
  const pick = (protein ?? named[0]).i
  return ingredients.map((ing, i) => (i === pick ? { ...ing, is_main: true } : ing))
}
