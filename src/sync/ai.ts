/**
 * Optional, network-only AI helpers — thin proxies to Groq's free API via
 * Supabase Edge Functions (see supabase/functions/). Every failure path —
 * sync not configured, offline, the function erroring — resolves to null
 * rather than throwing, so callers can always fall back to a local
 * alternative without their own try/catch.
 */
import { isSyncConfigured, getSupabase, supabaseUrl } from './supabase'
import { fileToCompressedDataUrl } from '../engine/image'
import { COMBO_PHOTO_BUCKET, comboShareKey } from '../engine/comboKey'
import type { Dish, PhotoCredit } from '../types'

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
  /** The one or two ingredients the dish is built around, as named in `ingredients`. */
  main?: string[]
  steps: string[]
  tips: string[]
}

/**
 * The full recipe behind a generate-dish suggestion — quantities and numbered
 * steps (see supabase/functions/generate-recipe). Asked for only when the
 * user opens it, so skipped suggestions never pay for the longer answer.
 */
export async function generateRecipeWithAi(
  dish: AiDish,
  servings: number,
  minutes?: number,
): Promise<AiRecipe | null> {
  if (!isSyncConfigured) return null
  const client = await getSupabase()
  if (!client) return null

  try {
    const { data, error } = await client.functions.invoke('generate-recipe', {
      body: { name: dish.name, instructions: dish.instructions, ingredients: dish.ingredients, servings, minutes },
    })
    if (error || !Array.isArray(data?.steps) || !Array.isArray(data?.ingredients)) return null
    return data as AiRecipe
  } catch {
    return null
  }
}

export type DishImageResult = { image: string } | { error: 'quota' | 'failed' }

/**
 * A dish's photo: Cloudflare FLUX.2's picture or a reason, never the
 * Pollinations fallback (`fallback: false` on the function), whose pictures
 * looked nothing like the rest. 'quota' means Cloudflare's free daily
 * allowance is used up until midnight UTC; the caller says so.
 */
export async function generateDishImageWithAi(name: string, ingredients: string[]): Promise<DishImageResult> {
  if (!isSyncConfigured) return { error: 'failed' }
  const client = await getSupabase()
  if (!client) return { error: 'failed' }

  try {
    const { data, error } = await client.functions.invoke('generate-dish-image', {
      body: { name, ingredients, fallback: false },
    })
    if (!error && typeof data?.image_data_url === 'string') return { image: await shrink(data.image_data_url, 900) }
    return { error: data?.error === 'quota' ? 'quota' : 'failed' }
  } catch {
    return { error: 'failed' }
  }
}

/** What to tell the user when a dish's photo couldn't be made. */
export function dishImageErrorText(error: 'quota' | 'failed'): string {
  return error === 'quota'
    ? 'המכסה היומית של מחולל התמונות נגמרה. היא מתחדשת בכל לילה ב־02:00, אפשר לנסות אז.'
    : 'לא הצלחתי ליצור תמונה. אפשר לנסות שוב.'
}

/**
 * Cloudflare's pictures come back at full size, 0.6-1 MB each. A picture is
 * kept on the dish as a data URL and synced as plain JSON (and the
 * roulette's are kept on the phone), so it's turned into a JPEG of a
 * sensible size first, like an uploaded photo: about 60-100 KB.
 */
async function shrink(dataUrl: string, maxDim: number): Promise<string> {
  if (dataUrl.length < 200_000) return dataUrl
  try {
    const blob = await (await fetch(dataUrl)).blob()
    return await fileToCompressedDataUrl(blob, maxDim)
  } catch {
    return dataUrl
  }
}

/**
 * The shared picture of a food, if any household has made it already: a
 * public file in the combo-photos bucket, named by comboShareKey. Nothing
 * there (or offline) resolves to null.
 */
async function sharedMealPicture(name: string): Promise<string | null> {
  if (!supabaseUrl) return null
  try {
    const key = await comboShareKey(name)
    const res = await fetch(`${supabaseUrl}/storage/v1/object/public/${COMBO_PHOTO_BUCKET}/${key}`)
    if (!res.ok || !(res.headers.get('content-type') ?? '').startsWith('image/')) return null
    return await fileToCompressedDataUrl(await res.blob(), 640)
  } catch {
    return null
  }
}

/**
 * The picture of one food on the roulette's plate, for a food the household
 * added; the starter foods' pictures come with the app, and the plate is put
 * together from them (see components/plateFoods.ts). One picture per name is
 * shared by every household: the stored one if there is one already (well
 * under a second, and none of the daily picture allowance), otherwise a new
 * one, which the function then stores for everyone (`share`). A new one is
 * Cloudflare FLUX.2 (about 5 s), or once its free daily allowance is used
 * up, NVIDIA's copy of the same model (slower at busy times, up to a minute
 * or two). Never Pollinations: its pictures looked nothing like the rest.
 * Asked for on a plain blue background, which is then cut away (see cutOut
 * in components/plateFoods.ts).
 */
export async function quickMealPicture(name: string): Promise<string | null> {
  if (!isSyncConfigured) return null
  const shared = await sharedMealPicture(name)
  if (shared) return shared
  const client = await getSupabase()
  if (!client) return null
  try {
    const { data, error } = await client.functions.invoke('generate-dish-image', {
      // The name alone: the picture is everyone's, not only this kitchen's.
      body: { name, square: true, fallback: false, share: true },
    })
    if (error || typeof data?.image_data_url !== 'string') return null
    return shrink(data.image_data_url, 640)
  } catch {
    return null
  }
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
 * and amounts so the steps match what the shopping list buys. The function
 * checks what it wrote and writes it again until it's good, so this can take
 * up to a minute or so. What goes on the dish: writtenRecipe in services/recipes.ts.
 */
export function generateDishRecipe(dish: Dish): Promise<AiRecipe | null> {
  const ingredients = dish.ingredients
    .filter((i) => i.name.trim())
    .map((i) => (i.quantity != null && i.unit ? `${i.name} (${i.quantity} ${i.unit})` : i.name))
  return generateRecipeWithAi(
    { name: dish.name, instructions: '', ingredients },
    // The dish's amounts are for all its days together (dishPortions).
    dish.fixed_servings ?? dish.base_servings * dish.max_cover_days,
    dish.prep_time_minutes,
  )
}

/** A recipe read from a link, with the dish's name and the page it came from. */
export interface LinkedRecipe extends AiRecipe {
  name: string
  url: string
}

export type LinkError = 'bad_link' | 'blocked' | 'no_recipe' | 'busy'

/** Reads the recipe behind a link to a recipe site or a TikTok video (see supabase/functions/read-recipe). */
export async function readRecipeFromLink(link: string): Promise<LinkedRecipe | { error: LinkError }> {
  if (!/https?:\/\/\S+\.\S+/.test(link)) return { error: 'bad_link' }
  const client = isSyncConfigured ? await getSupabase() : null
  if (!client) return { error: 'busy' }
  try {
    const { data, error } = await client.functions.invoke('read-recipe', { body: { url: link } })
    if (!error && Array.isArray(data?.steps) && Array.isArray(data?.ingredients)) return data as LinkedRecipe
    return { error: (['bad_link', 'blocked', 'no_recipe'] as const).find((e) => e === data?.error) ?? 'busy' }
  } catch {
    return { error: 'busy' }
  }
}

/** What to tell the user when a link's recipe couldn't be read. */
export function linkErrorText(error: LinkError): string {
  return {
    bad_link: 'הקישור לא תקין. צריך קישור מלא שמתחיל ב־https',
    blocked: 'האתר הזה לא מאפשר לקרוא ממנו מתכונים.',
    no_recipe: 'לא מצאתי שם מתכון. בטיקטוק הוא צריך להיות כתוב בתיאור או להיאמר בסרטון.',
    busy: 'לא הצלחתי לקרוא את המתכון עכשיו. אפשר לנסות שוב בעוד דקה.',
  }[error]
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
