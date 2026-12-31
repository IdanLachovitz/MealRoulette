import type { DishRecipe } from '../types'

/**
 * Whether the recipe starts the night before ("משרים את השעועית למשך הלילה").
 * The prep time counts only the cooking, so this has to be said next to it.
 * Read from the steps and not the tips, which also mention soaking as an
 * alternative.
 */
export function soaksOvernight(recipe: DishRecipe | null | undefined): boolean {
  return !!recipe?.steps.some((s) => /(משרים|להשרות|השריה|השרו|השרה)[^.]*(לילה|ערב קודם)/.test(s))
}
