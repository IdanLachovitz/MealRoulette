/**
 * A real-looking photo of a built meal, for the roulette's plate.
 *
 * Components have no photos, and a built meal isn't a library dish, so
 * there's nothing to show for "קוסקוס + קוביות בשר + סלט" but a drawing
 * (components/FoodPile.tsx). This asks the same AI that pictures a library
 * dish (the generate-dish-image edge function) for a photo of the whole
 * plate: the parts served side by side on a plain white plate, shot from
 * above. The drawing stays as what's shown meanwhile, and for good when
 * there's no AI (no sync configured, offline, the service failing).
 *
 * The function is used as it is, with the description of the plate sent
 * where it expects a dish name: it hands that to the model that writes the
 * English image prompt, so the framing asked for here carries through.
 *
 * A photo takes several seconds and costs a call, so each one is kept: in
 * memory for the session and in the local `meta` table across visits (it
 * never syncs; another phone just makes its own). Only the last
 * KEEP photos stay, so the table doesn't grow with every combination ever
 * drawn; a meal saved to the library gets a photo of its own there anyway.
 */
import { db, getMeta, setMeta } from '../db/db'
import { mealKey } from '../engine/food-look'
import { generateDishImageWithAi } from '../sync/ai'

const KEEP = 30
const INDEX = 'combo-photos'
const rowKey = (key: string) => `combo-photo:${key}`

const memory = new Map<string, string>()
const pending = new Map<string, Promise<string | null>>()

/** What the image model is asked to picture, in the words a person would use. */
export function comboPhotoPrompt(names: string[]): string {
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} ו${names[names.length - 1]}` : names[0]
  return (
    `צלחת לבנה עגולה וחלקה, מצולמת בדיוק מלמעלה במרכז התמונה, על שולחן עץ, ועליה מנה מוגשת של ${list}` +
    (names.length > 1 ? ', כל רכיב בנפרד זה לצד זה' : '') +
    '. צילום אוכל מציאותי ככל האפשר, אור טבעי'
  )
}

/**
 * The photo of this meal, made now if there isn't one yet. Resolves to null
 * when it can't be had; never throws.
 */
export function comboPhoto(names: string[]): Promise<string | null> {
  const key = mealKey(names)
  const known = memory.get(key)
  if (known) return Promise.resolve(known)
  const running = pending.get(key)
  if (running) return running

  const job = (async () => {
    try {
      const stored = await getMeta<string | null>(rowKey(key), null)
      if (stored) {
        memory.set(key, stored)
        return stored
      }
      const made = await generateDishImageWithAi(comboPhotoPrompt(names), [])
      if (!made) return null
      memory.set(key, made)
      // Remember it, and forget the oldest ones past the limit.
      const index = (await getMeta<string[]>(INDEX, [])).filter((k) => k !== key)
      index.push(key)
      const dropped = index.splice(0, Math.max(0, index.length - KEEP))
      await setMeta(rowKey(key), made)
      await setMeta(INDEX, index)
      await db.meta.bulkDelete(dropped.map(rowKey))
      return made
    } catch {
      return null
    } finally {
      pending.delete(key)
    }
  })()
  pending.set(key, job)
  return job
}
