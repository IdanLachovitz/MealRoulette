/**
 * Putting a recipe on a dish: one the AI writes from the dish itself, or one
 * read from a link (a recipe site or a TikTok video).
 */
import { db, getMeta, setMeta } from '../db/db'
import { save } from '../db/repo'
import { aiRecipeIngredients } from '../engine/ai-dish'
import { scaledQuantity, scales } from '../engine/seasoning'
import { generateDishRecipe, type AiRecipe, type LinkedRecipe } from '../sync/ai'
import { isSyncConfigured } from '../sync/supabase'
import { DEFAULT_SETTINGS } from '../types'
import type { Dish, Ingredient } from '../types'
import { refreshListsFor } from './week'

/**
 * A recipe's amounts are for so many portions, and a dish's for its people over
 * all its days (dishPortions). When the portions don't divide by the days, the
 * recipe counts as one day's and the amounts grow to match, all but the seasoning.
 */
function forAllDays(ingredients: Ingredient[], servings: number, days: number): Pick<Dish, 'ingredients' | 'base_servings'> {
  if (servings % days === 0) return { ingredients, base_servings: servings / days }
  return {
    ingredients: ingredients.map((i) =>
      i.quantity && scales(i) ? { ...i, quantity: Math.round(scaledQuantity(i, days)! * 100) / 100 } : i,
    ),
    base_servings: servings,
  }
}

/**
 * What a written recipe changes on its dish. The dish's own ingredients stay
 * as they are; one that has none yet (just added, only a name) takes the
 * recipe's, so its amounts reach the shopping list and match the steps.
 */
export function writtenRecipe(dish: Dish, recipe: AiRecipe): Partial<Dish> {
  return {
    recipe: { steps: recipe.steps, tips: recipe.tips },
    ...(dish.ingredients.some((i) => i.name.trim())
      ? {}
      : forAllDays(aiRecipeIngredients(recipe, recipe.main ?? []), recipe.servings, dish.max_cover_days)),
  }
}

/** A recipe from a link brings everything with it: its steps only fit its own ingredients. */
export function linkedRecipe(recipe: LinkedRecipe, days = 1): Partial<Dish> {
  return {
    recipe: { steps: recipe.steps, tips: recipe.tips, source: recipe.url },
    ...forAllDays(aiRecipeIngredients(recipe, recipe.main ?? []), recipe.servings, days),
    ...(recipe.prep_time_minutes ? { prep_time_minutes: recipe.prep_time_minutes } : {}),
  }
}

/** Dishes still waiting for their recipe: id → failed tries. On this phone only, the one they were added on. */
const WAITING = 'recipes_waiting'
const MAX_FAILURES = 6
/** The AI's free allowance is counted per minute, so a failed try waits it out. */
const RETRY_MS = 70_000

const waiting = () => getMeta<Record<string, number>>(WAITING, {})
/** In one transaction, so a dish added while another's recipe lands isn't lost. */
const changeWaiting = (change: (w: Record<string, number>) => void) =>
  db.transaction('rw', db.meta, async () => {
    const w = await waiting()
    change(w)
    await setMeta(WAITING, w)
  })

let running = false
let retry: ReturnType<typeof setTimeout> | undefined

/**
 * Fire-and-forget: new dishes get a recipe in the background, one at a time.
 * They're listed first, so one added offline, or just before the app was
 * closed, gets its recipe the next time.
 */
export function autoWriteRecipes(dishes: Dish[]): void {
  if (!isSyncConfigured) return
  void changeWaiting((w) => dishes.forEach((d) => (w[d.id] = 0)))
    .then(writeWaitingRecipes)
    .catch((e) => console.warn('[recipes]', e))
}

/** Works through the waiting list. Called on start, on coming back online, and after an add. */
export async function writeWaitingRecipes(): Promise<void> {
  if (running || !isSyncConfigured) return
  running = true
  clearTimeout(retry)
  try {
    for (;;) {
      const [id] = Object.entries(await waiting()).sort((a, b) => a[1] - b[1])[0] ?? []
      if (!id || !navigator.onLine) return
      const dish = await db.dishes.get(id)
      if (!dish || dish.deleted_at || dish.recipe) {
        await changeWaiting((w) => delete w[id])
        continue
      }
      const recipe = await generateDishRecipe(dish)
      if (!recipe) {
        if (!navigator.onLine) return
        await changeWaiting((w) => {
          w[id] = (w[id] ?? 0) + 1
          if (w[id] >= MAX_FAILURES) delete w[id]
        })
        retry = setTimeout(() => void writeWaitingRecipes(), RETRY_MS)
        return
      }
      // Read again: it may have been edited, or deleted, while this was written.
      const current = await db.dishes.get(id)
      if (current && !current.deleted_at && !current.recipe) {
        const change = writtenRecipe(current, recipe)
        await save('dishes', { ...current, ...change })
        if (change.ingredients) await refreshLists(current)
      }
      await changeWaiting((w) => delete w[id])
    }
  } finally {
    running = false
  }
}

/** The dish may already be on a day, with nothing of it on the shopping list. */
async function refreshLists(dish: Dish): Promise<void> {
  const household = await db.households.get(dish.household_id)
  await refreshListsFor(dish.id, dish.household_id, { ...DEFAULT_SETTINGS, ...(household?.settings ?? {}) })
}
