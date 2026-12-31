/**
 * Asking what a dish's amounts are for (BUG-47).
 *
 * They used to be for one day, and are now for all the dish's days together
 * (dishPortions in engine/shopping.ts). The starter dishes were converted, but
 * nothing in a dish the household wrote tells whether "300 גרם" was meant for a
 * day or for the whole pot, so each such dish is asked about once. The ones
 * still waiting are in the household's settings: answering on one phone answers
 * for both, and a dish added later is never asked about.
 */
import { db } from '../db/db'
import { save } from '../db/repo'
import { doubtfulAmounts } from '../db/seed'
import { DEFAULT_SETTINGS } from '../types'
import type { Dish } from '../types'
import { refreshListsFor } from './week'

/** One at a time: two quick answers would each write back the list without the other's. */
let queue: Promise<unknown> = Promise.resolve()
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work, work)
  queue = run.catch(() => {})
  return run
}

async function changeWaiting(householdId: string, change: (ids: string[]) => string[]): Promise<void> {
  const household = await db.households.get(householdId)
  if (!household) return
  const check_amounts = change(household.settings.check_amounts ?? [])
  await save('households', { ...household, settings: { ...household.settings, check_amounts } })
}

/** Lists the dishes to ask about, once per household, whichever phone gets there first. */
export function findDoubtfulAmounts(householdId: string): Promise<void> {
  return inTurn(async () => {
    const household = await db.households.get(householdId)
    if (!household || household.settings.check_amounts) return
    const dishes = await db.dishes.where('household_id').equals(householdId).toArray()
    const ids = dishes.filter((d) => !d.deleted_at && doubtfulAmounts(d).length).map((d) => d.id)
    await changeWaiting(householdId, () => ids)
  })
}

/** Dishes from a backup made before the change are in doubt like the ones here were. */
export function askAboutAmounts(householdId: string, dishes: Dish[]): Promise<void> {
  const ids = dishes.filter((d) => doubtfulAmounts(d).length).map((d) => d.id)
  if (!ids.length) return Promise.resolve()
  return inTurn(() => changeWaiting(householdId, (waiting) => [...new Set([...waiting, ...ids])]))
}

/**
 * The answer for one dish: amounts for one day are multiplied by its days, and
 * ones for all of them stay. Gives back the undo, or null when it has been
 * answered already (a double tap, or the other phone).
 */
export function answerAmounts(
  dishId: string,
  householdId: string,
  wereFor: 'one day' | 'all days',
): Promise<(() => Promise<void>) | null> {
  const refresh = async () => {
    const household = await db.households.get(householdId)
    await refreshListsFor(dishId, householdId, { ...DEFAULT_SETTINGS, ...(household?.settings ?? {}) })
  }
  return inTurn(async () => {
    const household = await db.households.get(householdId)
    const dish = await db.dishes.get(dishId)
    if (!dish || !household?.settings.check_amounts?.includes(dishId)) return null
    const before = dish.ingredients
    if (wereFor === 'one day') {
      const doubtful = new Set(doubtfulAmounts(dish))
      const ingredients = before.map((i) =>
        doubtful.has(i) ? { ...i, quantity: Math.round(i.quantity! * dish.max_cover_days * 100) / 100 } : i,
      )
      await save('dishes', { ...dish, ingredients })
    }
    await changeWaiting(householdId, (ids) => ids.filter((id) => id !== dishId))
    if (wereFor === 'one day') await refresh()

    return () =>
      inTurn(async () => {
        const current = await db.dishes.get(dishId)
        if (current && wereFor === 'one day') await save('dishes', { ...current, ingredients: before })
        await changeWaiting(householdId, (ids) => [...new Set([...ids, dishId])])
        if (wereFor === 'one day') await refresh()
      })
  })
}
