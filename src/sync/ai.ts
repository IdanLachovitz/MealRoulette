/**
 * Optional, network-only AI helpers — thin proxies to Groq's free API via
 * Supabase Edge Functions (see supabase/functions/). Every failure path —
 * sync not configured, offline, the function erroring — resolves to null
 * rather than throwing, so callers can always fall back to a local
 * alternative without their own try/catch.
 */
import { isSyncConfigured, getSupabase } from './supabase'
import type { Dish, DishRecipe, PhotoCredit } from '../types'

export interface AiDish {
  name: string
  instructions: string
  ingredients: string[]
}

export async function generateDishWithAi(ingredients: string[]): Promise<AiDish | null> {
  if (!isSyncConfigured) return null
  const client = await getSupabase()
  if (!client) return null

  try {
    const { data, error } = await client.functions.invoke('generate-dish', {
      body: { ingredients },
    })
    if (error || !data?.name) return null
    return data as AiDish
  } catch {
    return null
  }
}

export interface AiRecipe {
  servings: number
  prep_time_minutes: number | null
  ingredients: { name: string; amount: string }[]
  steps: string[]
  tips: string[]
}

/**
 * The full recipe behind a generate-dish suggestion — quantities and numbered
 * steps (see supabase/functions/generate-recipe). Asked for only when the
 * user opens it, so skipped suggestions never pay for the longer answer.
 */
export async function generateRecipeWithAi(dish: AiDish, servings: number): Promise<AiRecipe | null> {
  if (!isSyncConfigured) return null
  const client = await getSupabase()
  if (!client) return null

  try {
    const { data, error } = await client.functions.invoke('generate-recipe', {
      body: { name: dish.name, instructions: dish.instructions, ingredients: dish.ingredients, servings },
    })
    if (error || !Array.isArray(data?.steps) || !Array.isArray(data?.ingredients)) return null
    return data as AiRecipe
  } catch {
    return null
  }
}

/**
 * One-time picture generation for a dish with no photo yet (see
 * supabase/functions/generate-dish-image): Groq writes an English
 * food-photography prompt from the Hebrew name, Pollinations.ai renders it,
 * and the function hands back a ready data URL, the same shape as a
 * manually uploaded photo, so it drops straight into Dish.image_url and
 * stays with the dish. Slow at busy times: the server's network is shared
 * with other apps, and Pollinations' free tier allows each network about
 * one picture per 45 seconds. `square` (512×512) is for the round plate.
 */
export async function generateDishImageWithAi(
  name: string,
  ingredients: string[],
  { square = false }: { square?: boolean } = {},
): Promise<string | null> {
  if (!isSyncConfigured) return null
  const client = await getSupabase()
  if (!client) return null

  try {
    const { data, error } = await client.functions.invoke('generate-dish-image', {
      body: { name, ingredients, square },
    })
    if (error || typeof data?.image_data_url !== 'string') return null
    return data.image_data_url
  } catch {
    return null
  }
}

/** Pollinations' seed limit is a signed 32-bit int; the same name always draws the same picture. */
function seedFor(name: string) {
  let seed = 0
  for (let i = 0; i < name.length; i++) seed = ((seed * 31 + name.charCodeAt(i)) >>> 0) & 0x7fffffff
  return seed
}

/** Resolves once the picture has loaded (true) or failed or taken too long (false). */
function loadImage(url: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image()
    const timer = setTimeout(() => resolve(false), timeoutMs)
    img.referrerPolicy = 'no-referrer'
    img.onload = () => {
      clearTimeout(timer)
      resolve(img.naturalWidth > 0)
    }
    img.onerror = () => {
      clearTimeout(timer)
      resolve(false)
    }
    img.src = url
  })
}

/**
 * The roulette's quick meal picture, in a few seconds instead of up to two
 * minutes. The server only writes the English prompt (about a second); the
 * picture itself is loaded by the phone straight from Pollinations, as an
 * ordinary image, so it counts against the phone's own network and not the
 * server's busy shared one.
 *
 * It comes back as the picture's address, not its bytes: Pollinations
 * refuses scripted requests from web pages (fetch, which could read the
 * bytes, gets "Missing Turnstile token"), but serves a plain <img>. The
 * address is stable (same prompt and seed, same picture, cached on their
 * side), so it can be kept and shown again later.
 *
 * Falls back to the server rendering the whole picture, and a server that
 * predates `prompt_only` answers with a whole picture anyway.
 */
export async function quickMealPicture(name: string, ingredients: string[]): Promise<string | null> {
  if (!isSyncConfigured) return null
  const client = await getSupabase()
  if (!client) return null

  try {
    const { data, error } = await client.functions.invoke('generate-dish-image', {
      body: { name, ingredients, prompt_only: true, square: true },
    })
    if (!error && typeof data?.image_data_url === 'string') return data.image_data_url
    if (!error && typeof data?.prompt === 'string') {
      const url =
        `https://image.pollinations.ai/prompt/${encodeURIComponent(data.prompt)}` +
        `?width=512&height=512&seed=${seedFor(name)}&nologo=true`
      if (await loadImage(url, 45_000)) return url
    }
  } catch {
    // Falls through to the server rendering it.
  }
  return generateDishImageWithAi(name, ingredients, { square: true })
}

export interface CandidateDish {
  id: string
  name: string
  prep_time_minutes: number
}

/**
 * Optional preference signal for the weekly wizard (see
 * PlannerInput.preferredDishIds) — asks "pick-week-dishes" for a varied
 * shortlist from the given candidates. Never throws, never required: an
 * empty/null result just means the planner falls back to its own picks.
 */
export async function pickWeekDishesWithAi(
  candidates: CandidateDish[],
  count: number,
  recentNames: string[],
): Promise<string[] | null> {
  if (!isSyncConfigured || candidates.length === 0 || count < 1) return null
  const client = await getSupabase()
  if (!client) return null

  try {
    const { data, error } = await client.functions.invoke('pick-week-dishes', {
      body: { dishes: candidates, count, recentNames },
    })
    if (error || !Array.isArray(data?.dish_ids)) return null
    const validIds = new Set(candidates.map((c) => c.id))
    const picked = data.dish_ids.filter((id: unknown): id is string => typeof id === 'string' && validIds.has(id))
    return picked.length > 0 ? picked : null
  } catch {
    return null
  }
}

/**
 * A recipe for an existing library dish, written from its own ingredients
 * and amounts so the steps match what the shopping list buys. Only the steps
 * and tips come back — the dish's ingredient list stays the user's.
 */
export async function generateDishRecipe(dish: Dish): Promise<DishRecipe | null> {
  const ingredients = dish.ingredients
    .filter((i) => i.name.trim())
    .map((i) => (i.quantity != null && i.unit ? `${i.name} (${i.quantity} ${i.unit})` : i.name))
  const recipe = await generateRecipeWithAi(
    { name: dish.name, instructions: '', ingredients: ingredients.length ? ingredients : [dish.name] },
    dish.fixed_servings ?? dish.base_servings,
  )
  return recipe ? { steps: recipe.steps, tips: recipe.tips } : null
}

export interface FoundPhoto extends PhotoCredit {
  image_data_url: string
}

/**
 * A real, freely licensed photo of the dish from Wikimedia Commons or
 * Openverse (see supabase/functions/find-dish-photo). `exclude` lists photo
 * pages already tried, so asking again finds a different one.
 */
export async function findRealDishPhoto(
  name: string,
  ingredients: string[],
  exclude: string[] = [],
): Promise<FoundPhoto | null> {
  if (!isSyncConfigured) return null
  const client = await getSupabase()
  if (!client) return null

  try {
    const { data, error } = await client.functions.invoke('find-dish-photo', {
      body: { name, ingredients, exclude },
    })
    if (error || typeof data?.image_data_url !== 'string' || typeof data?.landing !== 'string') return null
    return data as FoundPhoto
  } catch {
    return null
  }
}
