import { db, getMeta, setMeta } from './db'
import type { Dish, DishRealPhoto } from '../types'

/**
 * In a shared kitchen a dish has one photo for everyone, so a partner's new one
 * used to replace yours without a word. Yours is kept here, on this phone only,
 * with which of the two to show. Undecided shows the shared one.
 */
export interface PhotoChoice {
  dish_id: string
  household_id: string
  mine: MyPhoto
  use: 'mine' | 'shared' | null
}

/** Only what differs from the shared dish: its own picture, its real photo, or both. */
export interface MyPhoto {
  image_url?: string
  real_photo?: DishRealPhoto
}

type Photo = Pick<Dish, 'image_url' | 'real_photo'>

/** The signed-in account, kept so a photo can be told to be this user's own (another device of theirs). */
export const USER_ID_KEY = 'user_id'

export function photoChanged(a: Photo, b: Photo): boolean {
  return a.image_url !== b.image_url || (a.real_photo?.image_url ?? null) !== (b.real_photo?.image_url ?? null)
}

/** What `mine` has that `shared` replaced with something else; null when nothing. A removed photo isn't offered. */
function replaced(mine: Photo, shared: Photo): MyPhoto | null {
  const kept: MyPhoto = {}
  if (mine.image_url && shared.image_url && mine.image_url !== shared.image_url) kept.image_url = mine.image_url
  if (mine.real_photo && shared.real_photo && mine.real_photo.image_url !== shared.real_photo.image_url) {
    kept.real_photo = mine.real_photo
  }
  return Object.keys(kept).length ? kept : null
}

/** A newer version of a dish is about to overwrite this phone's: keep the photo it replaces. */
export async function keepReplacedPhoto(local: Dish, remote: Dish): Promise<void> {
  if (!remote.photo_by || !photoChanged(local, remote)) return
  const me = await getMeta<string>(USER_ID_KEY, '')
  if (remote.photo_by === me) {
    // Changed by this user on another device, so the shared photo is theirs now.
    await db.photoChoices.delete(local.id)
    return
  }
  // The one being replaced was already the partner's.
  if (local.photo_by && local.photo_by !== me) return
  if (await db.photoChoices.get(local.id)) return
  const mine = replaced(local, remote)
  if (mine) await db.photoChoices.add({ dish_id: local.id, household_id: local.household_id, mine, use: null })
}

/**
 * Joining a partner's kitchen leaves this phone's own one behind, photos and
 * all. Once per kitchen, offer those photos for the dishes both have, by name.
 */
export async function offerEarlierPhotos(householdId: string): Promise<void> {
  const key = `earlier_photos_offered:${householdId}`
  if (await getMeta(key, false)) return
  const all = (await db.dishes.toArray()).filter((d) => !d.deleted_at)
  const here = all.filter((d) => d.household_id === householdId)
  if (here.length === 0) return
  const before = new Map(all.filter((d) => d.household_id !== householdId).map((d) => [d.name.trim(), d]))
  for (const dish of here) {
    const old = before.get(dish.name.trim())
    const mine = old && replaced(old, dish)
    if (!mine || (await db.photoChoices.get(dish.id))) continue
    await db.photoChoices.add({ dish_id: dish.id, household_id: householdId, mine, use: null })
  }
  await setMeta(key, true)
}
