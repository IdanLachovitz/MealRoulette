import 'fake-indexeddb/auto'
import { beforeEach, expect, it } from 'vitest'
import { db } from '../db/db'
import { blankDish, createHousehold, doubtfulAmounts, importSeedLibrary } from '../db/seed'
import type { Dish, Ingredient } from '../types'
import { answerAmounts, findDoubtfulAmounts } from './amounts'

let home = ''
const chicken: Ingredient = { name: 'עוף', quantity: 300, unit: 'גרם', is_scalable: true, aisle: 'בשר ודגים' }
const salt: Ingredient = { name: 'מלח', quantity: 1, unit: 'כפית', is_scalable: false, aisle: 'תבלינים' }

const add = async (id: string, days: number, more: Partial<Dish> = {}) => {
  await db.dishes.put({ ...blankDish(home, id, 30), id, max_cover_days: days, ingredients: [chicken, salt], ...more })
}
const waiting = async () => (await db.households.get(home))!.settings.check_amounts
const amounts = async (id: string) => (await db.dishes.get(id))!.ingredients.map((i) => i.quantity)

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  const household = await createHousehold()
  home = household.id
  // A household from before the question was there.
  const { check_amounts: _, ...settings } = household.settings
  await db.households.put({ ...household, settings })
})

it('asks about the dishes in doubt, once, and not about ones added later', async () => {
  await importSeedLibrary(home)
  await add('three', 3)
  await add('one', 1)
  await add('fixed', 3, { fixed_servings: 8 })
  await findDoubtfulAmounts(home)
  expect(await waiting()).toEqual(['three'])
  await add('later', 3)
  await findDoubtfulAmounts(home)
  expect(await waiting()).toEqual(['three'])
})

it('asks nothing in a new household', async () => {
  const { id } = await createHousehold()
  await db.dishes.put({ ...blankDish(id, 'חדשה', 30), max_cover_days: 3, ingredients: [chicken] })
  await findDoubtfulAmounts(id)
  expect((await db.households.get(id))!.settings.check_amounts).toEqual([])
})

it('multiplies only amounts that were for one day, once, and undoes it', async () => {
  await add('a', 3)
  await add('b', 3)
  await findDoubtfulAmounts(home)
  // Answered together, and one of them tapped twice.
  const [undo, again] = await Promise.all([
    answerAmounts('a', home, 'one day'),
    answerAmounts('a', home, 'one day'),
    answerAmounts('b', home, 'all days'),
  ])
  expect(again).toBeNull()
  expect(await waiting()).toEqual([])
  expect(await amounts('a')).toEqual([900, 1])
  expect(await amounts('b')).toEqual([300, 1])
  await undo!()
  expect(await waiting()).toEqual(['a'])
  expect(await amounts('a')).toEqual([300, 1])
})

it("neither asks about seasoning nor multiplies it, even where it's marked to scale", async () => {
  const lemon: Ingredient = { ...chicken, name: 'לימון', quantity: 2, unit: "יח'" }
  await add('mixed', 3, { ingredients: [chicken, lemon] })
  await add('seasoning only', 3, { ingredients: [lemon] })
  await findDoubtfulAmounts(home)
  expect(await waiting()).toEqual(['mixed'])
  await answerAmounts('mixed', home, 'one day')
  expect(await amounts('mixed')).toEqual([900, 2])
})

it('leaves the converted rows of a starter dish out of it', async () => {
  await importSeedLibrary(home)
  const lasagna = (await db.dishes.toArray()).find((d) => d.name === 'לזניה')!
  expect(doubtfulAmounts(lasagna)).toEqual([])
  expect(doubtfulAmounts({ ...lasagna, ingredients: [...lasagna.ingredients, chicken] })).toEqual([chicken])
})
