/**
 * Optional, network-only AI helpers — thin proxies to Groq's free API via
 * Supabase Edge Functions (see supabase/functions/). Every failure path —
 * sync not configured, offline, the function erroring — resolves to null
 * rather than throwing, so callers can always fall back to a local
 * alternative without their own try/catch.
 */
import { isSyncConfigured, getSupabase } from './supabase'
import { fileToCompressedDataUrl } from '../engine/image'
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

/**
 * The roulette plate's picture made on the server, Pollinations fallback
 * included: the plate would rather have some picture than none.
 */
async function platePictureFromServer(name: string, ingredients: string[]): Promise<string | null> {
  const client = await getSupabase()
  if (!client) return null
  try {
    const { data, error } = await client.functions.invoke('generate-dish-image', {
      body: { name, ingredients, square: true },
    })
    if (error || typeof data?.image_data_url !== 'string') return null
    return shrink(data.image_data_url, 640)
  } catch {
    return null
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
 * Pollinations' free tier draws one picture every 45 seconds per network.
 * Ask sooner and it still answers with a picture, of a bee saying "Free
 * limit reached", at the requested size and with no way for the page to
 * tell (the response can't be read from a web page). So the phone keeps to
 * the limit itself: the time of its last request is kept here, shared by
 * every tab.
 */
const PHONE_GAP_MS = 46_000
const PHONE_LAST_KEY = 'pollinations-last-request'

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(timer)
      resolve()
    })
  })

/** The first answer that isn't null, or null once every one of them is. */
function firstNonNull<T>(tries: Promise<T | null>[]): Promise<T | null> {
  return new Promise((resolve) => {
    let left = tries.length
    for (const t of tries) {
      void t.then(
        (v) => {
          if (v !== null) resolve(v)
          else if (--left === 0) resolve(null)
        },
        () => {
          if (--left === 0) resolve(null)
        },
      )
    }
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
 * When the phone asked less than 45 seconds ago (a quick re-spin), the
 * server renders it from its own network meanwhile, and the phone asks as
 * soon as its turn comes; whichever comes first is used. `signal` is
 * aborted when the meal is swapped away, so a request nobody waits for
 * doesn't use up the phone's turn. A server that predates `prompt_only`
 * answers with a whole picture, which is used as is.
 */
export async function quickMealPicture(
  name: string,
  ingredients: string[],
  signal?: AbortSignal,
): Promise<string | null> {
  if (!isSyncConfigured) return null
  const client = await getSupabase()
  if (!client) return null

  let prompt: string | null = null
  try {
    const { data, error } = await client.functions.invoke('generate-dish-image', {
      body: { name, ingredients, prompt_only: true, square: true },
    })
    if (!error && typeof data?.image_data_url === 'string') return shrink(data.image_data_url, 640)
    if (!error && typeof data?.prompt === 'string') prompt = data.prompt
  } catch {
    // The server renders it instead, below.
  }
  if (signal?.aborted) return null
  if (!prompt) return platePictureFromServer(name, ingredients)

  // It's shown inside the plate's well, so its own plate or bowl would
  // read as a plate inside a plate: the food fills the frame instead.
  const full = `${prompt} Overhead close-up, the food fills the whole frame edge to edge, no plate, bowl or table visible.`
  const url =
    `https://image.pollinations.ai/prompt/${encodeURIComponent(full)}` +
    `?width=512&height=512&seed=${seedFor(name)}&nologo=true`
  const fromPhone = async () => {
    const wait = Number(localStorage.getItem(PHONE_LAST_KEY) ?? 0) + PHONE_GAP_MS - Date.now()
    if (wait > 0) await sleep(wait, signal)
    // Another spin may have taken the turn meanwhile.
    if (signal?.aborted || Number(localStorage.getItem(PHONE_LAST_KEY) ?? 0) + PHONE_GAP_MS > Date.now()) {
      return null
    }
    localStorage.setItem(PHONE_LAST_KEY, String(Date.now()))
    return (await loadImage(url, 45_000)) ? url : null
  }
  const phoneFree = Number(localStorage.getItem(PHONE_LAST_KEY) ?? 0) + PHONE_GAP_MS <= Date.now()
  if (phoneFree) {
    const got = await fromPhone()
    if (got || signal?.aborted) return got
    return platePictureFromServer(name, ingredients)
  }
  return firstNonNull([fromPhone(), platePictureFromServer(name, ingredients)])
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
