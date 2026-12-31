/**
 * Saving the library to a file and reading it back. The file could always be
 * written, but nothing could open it again, which isn't much of a backup.
 *
 * A file is read field by field, never copied whole: rows are pushed to the
 * server as they are, and one key it has no column for stops the table syncing
 * (see "Adding a field to a synced type" in CLAUDE.md).
 */
import { db } from '../db/db'
import { alive, saveMany } from '../db/repo'
import { blankComponent, blankDish, wholeDishAmounts } from '../db/seed'
import { askAboutAmounts } from './amounts'
import { AISLES, UNITS } from '../types'
import type { Component, ComponentType, Dish, DishRealPhoto, DishRecipe, Effort, Ingredient } from '../types'

/**
 * A row without whose it is: a file gets passed around, and which household or
 * account it came from is nobody's business. Reading a file never needed them.
 */
type Shareable<T> = Omit<T, 'household_id' | 'created_by' | 'photo_by'>

export interface LibraryBackup {
  schema: string
  exported_at: string
  dishes: Shareable<Dish>[]
  components: Shareable<Component>[]
}

function shareable<T extends Dish | Component>(row: T): Shareable<T> {
  const { household_id: _household, created_by: _creator, photo_by: _photographer, ...rest } = row as T & Partial<Dish>
  return rest as Shareable<T>
}

/** When a dish's amounts became for all its days: an older file may have them for one. */
const WHOLE_DISH_SINCE = '2026-12-31T11:16'

type Loose = Record<string, unknown>
const isObject = (v: unknown): v is Loose => typeof v === 'object' && v !== null && !Array.isArray(v)
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const whole = (v: unknown, min: number, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.round(v)) : fallback
const texts = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

function readIngredients(v: unknown): Ingredient[] {
  if (!Array.isArray(v)) return []
  return v.filter(isObject).flatMap((raw) => {
    const name = text(raw.name, 80)
    if (!name) return []
    const unit = UNITS.find((u) => u === raw.unit) ?? null
    return [
      {
        name,
        quantity: typeof raw.quantity === 'number' && raw.quantity >= 0 ? raw.quantity : null,
        unit,
        is_scalable: raw.is_scalable !== false,
        aisle: AISLES.find((a) => a === raw.aisle) ?? 'אחר',
        ...(raw.is_main === true ? { is_main: true } : {}),
      },
    ]
  })
}

function readRecipe(v: unknown): DishRecipe | null {
  if (!isObject(v)) return null
  const steps = texts(v.steps)
  const source = typeof v.source === 'string' && /^https?:\/\//.test(v.source) ? v.source : null
  return steps.length ? { steps, tips: texts(v.tips), ...(source ? { source } : {}) } : null
}

/** The photo and its credit go together: the license asks for the credit, so half of it is no use. */
function readRealPhoto(v: unknown): DishRealPhoto | null {
  if (!isObject(v)) return null
  const orNull = (x: unknown) => (typeof x === 'string' ? x : null)
  const { image_url, license, landing } = v
  if (typeof image_url !== 'string' || !image_url.startsWith('data:image/')) return null
  if (typeof license !== 'string' || typeof landing !== 'string' || !landing.startsWith('https://')) return null
  return {
    image_url,
    license,
    landing,
    title: text(v.title, 300),
    creator: orNull(v.creator),
    creator_url: orNull(v.creator_url),
    license_version: orNull(v.license_version),
    license_url: orNull(v.license_url),
  }
}

/** The file's dishes and components as fresh rows for this household. Throws a message to show. */
export function readBackup(json: string, householdId: string): { dishes: Dish[]; components: Component[] } {
  let data: unknown
  try {
    data = JSON.parse(json)
  } catch {
    throw new Error('זה לא קובץ גיבוי תקין')
  }
  if (!isObject(data) || (!Array.isArray(data.dishes) && !Array.isArray(data.components))) {
    throw new Error('אין בקובץ הזה מנות או רכיבים')
  }

  const dishes = (Array.isArray(data.dishes) ? data.dishes : []).filter(isObject).flatMap((raw): Dish[] => {
    const name = text(raw.name, 60)
    if (!name) return []
    const recipe = readRecipe(raw.recipe)
    const realPhoto = readRealPhoto(raw.real_photo)
    const image = typeof raw.image_url === 'string' ? raw.image_url : ''
    return [
      {
        ...blankDish(householdId, name, whole(raw.prep_time_minutes, 0, 30)),
        effort: (['קל', 'בינוני', 'מושקע'] as Effort[]).find((e) => e === raw.effort) ?? 'בינוני',
        tags: texts(raw.tags),
        base_servings: whole(raw.base_servings, 1, 2),
        fixed_servings: typeof raw.fixed_servings === 'number' ? whole(raw.fixed_servings, 1, 1) : null,
        max_cover_days: Math.min(4, whole(raw.max_cover_days, 1, 1)),
        ingredients: readIngredients(raw.ingredients),
        is_active: raw.is_active !== false,
        is_excluded: raw.is_excluded === true,
        // A picture the app made or bundled; never an address on another site.
        image_url: /^data:image\//.test(image) || /(^|\/)dish-photos\/[\w-]+\.\w+$/.test(image) ? image : null,
        ...(raw.is_favorite === true ? { is_favorite: true } : {}),
        ...(recipe ? { recipe } : {}),
        ...(realPhoto ? { real_photo: realPhoto } : {}),
      },
    ]
  })

  const components = (Array.isArray(data.components) ? data.components : [])
    .filter(isObject)
    .flatMap((raw): Component[] => {
      const name = text(raw.name, 60)
      const type = (['protein', 'carb', 'veg'] as ComponentType[]).find((t) => t === raw.type)
      if (!name || !type) return []
      return [
        {
          ...blankComponent(householdId, name, type, whole(raw.prep_time_minutes, 0, 30)),
          base_servings: whole(raw.base_servings, 1, 2),
          ingredients: readIngredients(raw.ingredients),
          is_active: raw.is_active !== false,
          is_excluded: raw.is_excluded === true,
        },
      ]
    })

  if (dishes.length + components.length === 0) throw new Error('אין בקובץ הזה מנות או רכיבים')
  return { dishes, components }
}

/** Adds what the library doesn't have, by name. What's already there is never changed. */
export async function importBackup(
  json: string,
  householdId: string,
): Promise<{ dishes: number; components: number; skipped: number }> {
  const file = readBackup(json, householdId)
  const haveDishes = new Set(
    alive(await db.dishes.where('household_id').equals(householdId).toArray()).map((d) => d.name.trim()),
  )
  const haveComponents = new Set(
    alive(await db.components.where('household_id').equals(householdId).toArray()).map(
      (c) => `${c.type}:${c.name.trim()}`,
    ),
  )
  // The set grows as it goes, so a name twice in the file comes in once.
  const claim = (set: Set<string>, key: string) => !set.has(key) && !!set.add(key)
  // An older backup has the starter dishes' amounts for one day.
  const dishes = file.dishes.filter((d) => claim(haveDishes, d.name)).map((d) => wholeDishAmounts(d) ?? d)
  const components = file.components.filter((c) => claim(haveComponents, `${c.type}:${c.name}`))
  if (dishes.length) await saveMany('dishes', dishes)
  const { exported_at } = JSON.parse(json) as { exported_at?: unknown }
  if (typeof exported_at !== 'string' || exported_at < WHOLE_DISH_SINCE) await askAboutAmounts(householdId, dishes)
  if (components.length) await saveMany('components', components)
  return {
    dishes: dishes.length,
    components: components.length,
    skipped: file.dishes.length + file.components.length - dishes.length - components.length,
  }
}

export async function exportLibrary(householdId: string): Promise<LibraryBackup> {
  const [dishes, components] = await Promise.all([
    db.dishes.where('household_id').equals(householdId).toArray(),
    db.components.where('household_id').equals(householdId).toArray(),
  ])
  return {
    schema: 'meal-planner v1.1',
    exported_at: new Date().toISOString(),
    dishes: alive(dishes).map(shareable),
    components: alive(components).map(shareable),
  }
}
