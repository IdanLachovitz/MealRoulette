/**
 * First-run library import.
 *
 * The seed file is the starting point your girlfriend put together — 74 dishes and
 * 28 components. It is not a closed catalogue: everything here is editable, and the
 * three add paths (library +, roulette shortcut, bulk paste) keep it growing.
 */
import seedData from './seed-data.json'
import seedRecipes from './seed-recipes.json'
import { scales } from '../engine/seasoning'
import { db, getMeta, setMeta } from './db'
import { newId, now, save, saveMany, setCurrentHouseholdId } from './repo'
import { DEFAULT_SETTINGS } from '../types'
import type { Component, ComponentType, Dish, DishRecipe, Household, Ingredient } from '../types'

interface SeedDish {
  name: string
  prep_time_minutes: number
  max_cover_days: number
  is_active: boolean
  fixed_servings: number | null
  ingredients: Ingredient[]
  image_url?: string
}

interface SeedComponent {
  name: string
  type: string
  prep_time_minutes: number
  is_active: boolean
  ingredients: Ingredient[]
}

export function makeInviteCode(): string {
  // No 0/O/1/I — this gets read aloud and typed on a phone.
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  return Array.from({ length: 6 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join(
    '',
  )
}

export function blankDish(householdId: string, name: string, prepTime: number): Dish {
  return {
    id: newId(),
    household_id: householdId,
    updated_at: now(),
    deleted_at: null,
    name: name.trim(),
    prep_time_minutes: prepTime,
    effort: 'בינוני',
    tags: [],
    base_servings: DEFAULT_SETTINGS.default_diners,
    fixed_servings: null,
    max_cover_days: 1,
    ingredients: [],
    is_active: true,
    is_excluded: false,
    image_url: null,
    created_by: null,
  }
}

export function blankComponent(
  householdId: string,
  name: string,
  type: ComponentType,
  prepTime: number,
): Component {
  return {
    id: newId(),
    household_id: householdId,
    updated_at: now(),
    deleted_at: null,
    name: name.trim(),
    type,
    prep_time_minutes: prepTime,
    base_servings: DEFAULT_SETTINGS.default_diners,
    ingredients: [],
    is_active: true,
    is_excluded: false,
  }
}

export async function createHousehold(name = 'המטבח שלנו', diners = 2): Promise<Household> {
  const household: Household = {
    id: newId(),
    household_id: '',
    updated_at: now(),
    deleted_at: null,
    name,
    invite_code: makeInviteCode(),
    // Nothing written under the old rule for amounts, so nothing to ask about.
    settings: { ...DEFAULT_SETTINGS, default_diners: diners, check_amounts: [] },
  }
  household.household_id = household.id
  await db.households.put(household)
  await setCurrentHouseholdId(household.id)
  return household
}

/** A seed dish's image_url is a path relative to the app root (e.g. "dish-photos/dish-01.jpg"). */
function seedImageUrl(path: string | undefined): string | null {
  return path ? import.meta.env.BASE_URL + path : null
}

/**
 * Bump whenever the main-ingredient marks in seed-data.json are revised, so
 * households that already imported the library pick up the new picks once.
 */
const SEED_MAINS_VERSION = 2

/**
 * Set an already-imported dish's main-ingredient marks to exactly the seed's,
 * matching ingredients by name so any other edits to the list survive.
 * Returns null when nothing would change, or when none of the seed's mains are
 * in the list anymore (the dish was reworked — leave its marks to the user).
 */
function markMains(existing: Ingredient[], seed: Ingredient[]): Ingredient[] | null {
  const mainNames = new Set(seed.filter((ing) => ing.is_main).map((ing) => ing.name.trim()))
  if (!existing.some((ing) => mainNames.has(ing.name.trim()))) return null
  let changed = false
  const next = existing.map(({ is_main, ...ing }) => {
    const main = mainNames.has(ing.name.trim())
    if (main !== !!is_main) changed = true
    return main ? { ...ing, is_main: true } : ing
  })
  return changed ? next : null
}

/**
 * Apply the seed's main-ingredient marks to this household's library dishes,
 * once per SEED_MAINS_VERSION. Runs on startup and after an import. Because it
 * only runs when the version is bumped, marks the user changes by hand stay
 * put until the next revision of the seed's picks.
 */
export async function applySeedMains(householdId: string): Promise<number> {
  const metaKey = `seed_mains_version:${householdId}`
  if ((await getMeta<number>(metaKey, 0)) >= SEED_MAINS_VERSION) return 0

  const seedByName = new Map(
    (seedData as { dishes: SeedDish[] }).dishes.map((d) => [d.name.trim(), d]),
  )
  const dishes = (await db.dishes.where('household_id').equals(householdId).toArray()).filter(
    (d) => !d.deleted_at,
  )
  let updated = 0
  for (const dish of dishes) {
    const seed = seedByName.get(dish.name.trim())
    const withMains = seed && markMains(dish.ingredients, seed.ingredients)
    if (withMains) {
      await save('dishes', { ...dish, ingredients: withMains })
      updated++
    }
  }
  await setMeta(metaKey, SEED_MAINS_VERSION)
  return updated
}

/**
 * The times these starter dishes first came with, which left out most of what
 * their recipes take. Pots, not pressure cookers, set the new ones, except for
 * the hamin, whose recipe is written for one.
 */
const FIRST_SEED_TIMES: Record<string, number> = {
  'בשר עם פטריות וערמונים': 60,
  'אורז לבן עם קוביות בשר ושעועית ברוטב אדום': 60,
  'טבחה שעועית': 60,
  "ג'חנון": 30,
  חמין: 40,
}

/** Once per household, corrects those times where they were never changed by hand. */
export async function applySeedTimes(householdId: string): Promise<number> {
  const metaKey = `seed_times_fixed:${householdId}`
  if (await getMeta<boolean>(metaKey, false)) return 0
  const times = new Map((seedData as { dishes: SeedDish[] }).dishes.map((d) => [d.name, d.prep_time_minutes]))
  const stale = (await db.dishes.where('household_id').equals(householdId).toArray()).filter(
    (d) => !d.deleted_at && FIRST_SEED_TIMES[d.name.trim()] === d.prep_time_minutes,
  )
  for (const dish of stale) await save('dishes', { ...dish, prep_time_minutes: times.get(dish.name.trim())! })
  await setMeta(metaKey, true)
  return stale.length
}

/**
 * A starter dish's amounts used to be for one day, and are now for all its days
 * together (dishPortions in engine/shopping.ts): its rows are multiplied by its
 * days. Only an amount that's still the one the library came with, so one that
 * was changed by hand, or already converted on the other phone, stays as it is.
 * Null when there's nothing to change.
 */
export function wholeDishAmounts(dish: Dish): Dish | null {
  const seed = (seedData as { dishes: SeedDish[] }).dishes.find((d) => d.name.trim() === dish.name.trim())
  const days = dish.max_cover_days
  if (!seed || seed.max_cover_days < 2 || days < 2 || dish.fixed_servings) return null
  let changed = false
  const ingredients = dish.ingredients.map((ing) => {
    const now = seed.ingredients.find((s) => s.name === ing.name && s.unit === ing.unit && s.is_scalable)
    if (!ing.quantity || !ing.is_scalable || !now?.quantity) return ing
    if (Math.abs(ing.quantity - now.quantity / seed.max_cover_days) > 0.01) return ing
    changed = true
    return { ...ing, quantity: Math.round(ing.quantity * days * 100) / 100 }
  })
  return changed ? { ...dish, ingredients } : null
}

/**
 * The amounts of a dish for several days that may still be for one: all but
 * those the library came with, which wholeDishAmounts has converted. Nobody but
 * whoever wrote them knows (services/amounts.ts asks). Seasoning isn't in doubt,
 * as its amount is the same for any number of days.
 */
export function doubtfulAmounts(dish: Dish): Ingredient[] {
  const days = dish.max_cover_days
  if (days < 2 || dish.fixed_servings) return []
  const seed = (seedData as { dishes: SeedDish[] }).dishes.find((d) => d.name.trim() === dish.name.trim())
  return dish.ingredients.filter((ing) => {
    if (!ing.name.trim() || !ing.quantity || ing.quantity < 0 || !scales(ing)) return false
    const from = seed && seed.max_cover_days > 1 && seed.ingredients.find((s) => s.name === ing.name && s.unit === ing.unit)
    if (!from || !from.quantity) return true
    // As the library has it, or converted by the days the household gave the dish.
    return ![from.quantity, (from.quantity / seed.max_cover_days) * days].some((q) => Math.abs(q - ing.quantity!) <= 0.02)
  })
}

/** Once per household, before anything is worked out from the amounts (see cleanOldData). */
export async function applyWholeDishAmounts(householdId: string): Promise<number> {
  const metaKey = `seed_whole_dish_amounts:${householdId}`
  if (await getMeta<boolean>(metaKey, false)) return 0
  const changed = (await db.dishes.where('household_id').equals(householdId).toArray())
    .filter((d) => !d.deleted_at)
    .map(wholeDishAmounts)
    .filter((d): d is Dish => !!d)
  if (changed.length) await saveMany('dishes', changed)
  await setMeta(metaKey, true)
  return changed.length
}

/**
 * Import the bundled starter library into a household.
 *
 * Safe to run more than once: a seed item whose name isn't in the household
 * yet gets inserted. A seed item that's already there is normally left alone
 * (it may have been edited since) — the exceptions are ingredients and the
 * photo, which get backfilled onto an already-imported item that still has
 * none, so a household that imported before that data existed picks it up
 * on the next import without losing any other edits or duplicating anything.
 * Main-ingredient marks are handled separately, by applySeedMains.
 * A dish with its own photo (AI-generated or manually uploaded) is never
 * overwritten by the seed's bundled one.
 */
export async function importSeedLibrary(householdId: string): Promise<{
  dishes: number
  components: number
  backfilled: number
}> {
  const data = seedData as { dishes: SeedDish[]; components: SeedComponent[] }

  const existingDishes = (await db.dishes.where('household_id').equals(householdId).toArray()).filter(
    (d) => !d.deleted_at,
  )
  const existingComponents = (
    await db.components.where('household_id').equals(householdId).toArray()
  ).filter((c) => !c.deleted_at)

  const dishByName = new Map(existingDishes.map((d) => [d.name.trim(), d]))
  const componentByKey = new Map(existingComponents.map((c) => [`${c.type}:${c.name.trim()}`, c]))

  const newDishes: Dish[] = []
  const backfillDishes: Dish[] = []
  for (const d of data.dishes) {
    const existing = dishByName.get(d.name.trim())
    if (!existing) {
      newDishes.push({
        ...blankDish(householdId, d.name, d.prep_time_minutes),
        max_cover_days: d.max_cover_days,
        fixed_servings: d.fixed_servings,
        is_active: d.is_active,
        ingredients: d.ingredients,
        recipe: (seedRecipes as Record<string, DishRecipe>)[d.name] ?? null,
        image_url: seedImageUrl(d.image_url),
      })
    } else {
      const patch: Partial<Dish> = {}
      if (existing.ingredients.length === 0 && d.ingredients.length > 0) patch.ingredients = d.ingredients
      if (!existing.image_url && d.image_url) patch.image_url = seedImageUrl(d.image_url)
      if (Object.keys(patch).length > 0) backfillDishes.push({ ...existing, ...patch })
    }
  }

  const newComponents: Component[] = []
  const backfillComponents: Component[] = []
  for (const c of data.components) {
    const key = `${c.type}:${c.name.trim()}`
    const existing = componentByKey.get(key)
    if (!existing) {
      newComponents.push({
        ...blankComponent(householdId, c.name, c.type as ComponentType, c.prep_time_minutes),
        is_active: c.is_active,
        ingredients: c.ingredients,
      })
    } else if (existing.ingredients.length === 0 && c.ingredients.length > 0) {
      backfillComponents.push({ ...existing, ingredients: c.ingredients })
    }
  }

  if (newDishes.length) await saveMany('dishes', newDishes)
  if (newComponents.length) await saveMany('components', newComponents)
  for (const d of backfillDishes) await save('dishes', d)
  for (const c of backfillComponents) await save('components', c)
  const remarked = await applySeedMains(householdId)

  return {
    dishes: newDishes.length,
    components: newComponents.length,
    backfilled: backfillDishes.length + backfillComponents.length + remarked,
  }
}

export const SEED_COUNTS = {
  dishes: (seedData as { dishes: unknown[] }).dishes.length,
  components: (seedData as { components: unknown[] }).components.length,
}
