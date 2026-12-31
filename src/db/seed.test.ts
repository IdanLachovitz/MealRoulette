// fake-indexeddb must be set up before db.ts's module-level `new MealDb()`
// runs — that's why this import comes before everything else.
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db'
import { applySeedMains, applySeedTimes, blankDish, wholeDishAmounts } from './seed'
import seedData from './seed-data.json'
import type { Ingredient } from '../types'

const HOUSEHOLD_ID = 'house-1'
const RICE_DISH = 'אורז לבן עם קוביות בשר ושעועית ברוטב אדום'

const mains = (ingredients: Ingredient[]) =>
  ingredients.filter((ing) => ing.is_main).map((ing) => ing.name)

/** The dish as an earlier seed revision marked it — beans instead of rice. */
function staleRiceDish() {
  const seed = (seedData as { dishes: { name: string; ingredients: Ingredient[] }[] }).dishes.find(
    (d) => d.name === RICE_DISH,
  )!
  return {
    ...blankDish(HOUSEHOLD_ID, RICE_DISH, 60),
    ingredients: seed.ingredients.map(({ is_main: _, ...ing }) =>
      ing.name === 'בשר בקוביות' || ing.name === 'שעועית' ? { ...ing, is_main: true } : ing,
    ),
  }
}

describe('applySeedMains', () => {
  beforeEach(async () => {
    await db.dishes.clear()
    await db.meta.clear()
    await db.outbox.clear()
  })

  it('every seed dish has one or two mains', () => {
    for (const d of (seedData as { dishes: { ingredients: Ingredient[] }[] }).dishes) {
      expect(mains(d.ingredients).length).toBeGreaterThanOrEqual(1)
      expect(mains(d.ingredients).length).toBeLessThanOrEqual(2)
    }
  })

  it('replaces stale marks from an earlier seed revision with the current ones', async () => {
    const dish = staleRiceDish()
    await db.dishes.put(dish)

    expect(await applySeedMains(HOUSEHOLD_ID)).toBe(1)
    expect(mains((await db.dishes.get(dish.id))!.ingredients)).toEqual(['בשר בקוביות', 'אורז לבן'])
  })

  it('runs once per version, so marks changed by hand afterwards survive', async () => {
    const dish = staleRiceDish()
    await db.dishes.put(dish)
    await applySeedMains(HOUSEHOLD_ID)

    await db.dishes.put(dish) // the user sets the marks back by hand
    expect(await applySeedMains(HOUSEHOLD_ID)).toBe(0)
    expect(mains((await db.dishes.get(dish.id))!.ingredients)).toEqual(['בשר בקוביות', 'שעועית'])
  })
})

describe('wholeDishAmounts', () => {
  const lasagna = (quantity: number, max_cover_days = 3) => ({
    ...blankDish(HOUSEHOLD_ID, 'לזניה', 60),
    max_cover_days,
    ingredients: seedData.dishes
      .find((d) => d.name === 'לזניה')!
      .ingredients.filter((i) => i.is_scalable && i.quantity)
      .slice(0, 1)
      .map((i) => ({ ...i, quantity }) as Ingredient),
  })
  const seed = seedData.dishes.find((d) => d.name === 'לזניה')!
  const now = seed.ingredients.find((i) => i.is_scalable && i.quantity)!.quantity!
  const old = now / seed.max_cover_days

  it("makes a starter dish's amounts cover all its days, once", () => {
    const converted = wholeDishAmounts(lasagna(old, seed.max_cover_days))!
    expect(converted.ingredients[0].quantity).toBeCloseTo(now)
    expect(wholeDishAmounts(converted)).toBeNull()
  })

  it('leaves an amount changed by hand, and a dish of the household', () => {
    expect(wholeDishAmounts(lasagna(old + 7))).toBeNull()
    expect(wholeDishAmounts({ ...lasagna(old), name: 'מנה שלנו' })).toBeNull()
  })
})

describe('applySeedTimes', () => {
  it('corrects a starter time once, and leaves one the user set', async () => {
    await Promise.all([db.dishes.clear(), db.meta.clear(), db.outbox.clear()])
    const jachnun = blankDish(HOUSEHOLD_ID, "ג'חנון", 30)
    const hamin = blankDish(HOUSEHOLD_ID, 'חמין', 55)
    await db.dishes.bulkPut([jachnun, hamin])
    expect(await applySeedTimes(HOUSEHOLD_ID)).toBe(1)
    expect((await db.dishes.get(jachnun.id))!.prep_time_minutes).toBe(70)
    expect((await db.dishes.get(hamin.id))!.prep_time_minutes).toBe(55)
    expect(await applySeedTimes(HOUSEHOLD_ID)).toBe(0)
  })
})
