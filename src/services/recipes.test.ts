import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../sync/supabase', async (original) => ({ ...(await original<object>()), isSyncConfigured: true }))
vi.mock('../sync/ai', async (original) => ({ ...(await original<object>()), generateDishRecipe: vi.fn() }))

import { db, getMeta } from '../db/db'
import { save } from '../db/repo'
import { blankDish, importSeedLibrary } from '../db/seed'
import { generateDishRecipe, type AiRecipe } from '../sync/ai'
import { autoWriteRecipes, linkedRecipe, writeWaitingRecipes } from './recipes'

const HOME = '11111111-1111-4111-8111-111111111111'
const written: AiRecipe = {
  servings: 2,
  prep_time_minutes: 30,
  ingredients: [
    { name: 'שמן זית', amount: '2 כף' },
    { name: 'עדשים', amount: '1.5 כוס' },
  ],
  main: ['עדשים'],
  steps: ['מבשלים 25 דקות.'],
  tips: [],
}
const ask = vi.mocked(generateDishRecipe)
const waiting = async () => Object.keys(await getMeta<Record<string, number>>('recipes_waiting', {}))

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  ask.mockReset()
  vi.stubGlobal('navigator', { onLine: true })
})

describe('a new dish gets a recipe', () => {
  it('with its ingredients, when it had none', async () => {
    ask.mockResolvedValue(written)
    const dish = await save('dishes', blankDish(HOME, 'מרק עדשים', 40))
    autoWriteRecipes([dish])
    await vi.waitFor(async () => expect(await waiting()).toEqual([]))
    await vi.waitFor(async () => expect((await db.dishes.get(dish.id))!.recipe?.steps).toEqual(written.steps))
    const { ingredients, prep_time_minutes } = (await db.dishes.get(dish.id))!
    expect(ingredients.map((i) => [i.name, i.quantity, i.unit, !!i.is_main])).toEqual([
      ['שמן זית', 2, 'כף', false],
      ['עדשים', 1.5, 'כוס', true],
    ])
    expect(prep_time_minutes).toBe(40)
  })

  it('and keeps what was edited while it was being written', async () => {
    const dish = await save('dishes', blankDish(HOME, 'מרק עדשים', 40))
    const mine = [{ name: 'גזר', quantity: 3, unit: "יח'" as const, is_scalable: true, aisle: 'ירקות' as const }]
    ask.mockImplementation(async () => {
      await save('dishes', { ...dish, name: 'מרק כתום', ingredients: mine })
      return written
    })
    autoWriteRecipes([dish])
    await vi.waitFor(async () => expect((await db.dishes.get(dish.id))!.recipe).toBeTruthy())
    expect(await db.dishes.get(dish.id)).toMatchObject({ name: 'מרק כתום', ingredients: mine })
  })

  it('later, when it was added offline', async () => {
    vi.stubGlobal('navigator', { onLine: false })
    ask.mockResolvedValue(written)
    const dish = await save('dishes', blankDish(HOME, 'מרק עדשים', 40))
    autoWriteRecipes([dish])
    await vi.waitFor(async () => expect(await waiting()).toEqual([dish.id]))
    await new Promise((r) => setTimeout(r, 30))
    expect(ask).not.toHaveBeenCalled()
    vi.stubGlobal('navigator', { onLine: true })
    await writeWaitingRecipes()
    expect((await db.dishes.get(dish.id))!.recipe).toBeTruthy()
    expect(await waiting()).toEqual([])
  })

  it('stays waiting when the AI is busy', async () => {
    ask.mockResolvedValue(null)
    const dish = await save('dishes', blankDish(HOME, 'מרק עדשים', 40))
    autoWriteRecipes([dish])
    await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 30))
    expect(await waiting()).toEqual([dish.id])
    expect((await db.dishes.get(dish.id))!.recipe).toBeFalsy()
  })
})

it('a recipe from a link brings its own ingredients, time and source', () => {
  expect(linkedRecipe({ ...written, name: 'מרק', url: 'https://example.com/soup' })).toMatchObject({
    recipe: { source: 'https://example.com/soup' },
    prep_time_minutes: 30,
    base_servings: 2,
  })
})

it('a recipe from a link fits a dish that lasts several days', () => {
  const four = { ...written, servings: 4, name: 'מרק', url: 'https://example.com/soup' }
  const amounts = (days: number) => {
    const { ingredients, base_servings } = linkedRecipe(four, days)
    return { base: base_servings, quantity: ingredients!.find((i) => i.quantity && i.is_scalable)!.quantity! }
  }
  const once = amounts(1)
  expect(once.base).toBe(4)
  expect(amounts(2)).toEqual({ base: 2, quantity: once.quantity })
  expect(amounts(3)).toEqual({ base: 4, quantity: once.quantity * 3 })
})

it('leaves the seasoning of a one-day recipe alone in a dish for several', () => {
  const recipe = {
    ...written,
    servings: 2,
    ingredients: [
      { name: 'חזה עוף', amount: '400 גרם' },
      { name: 'לימון', amount: '1 יחידה' },
    ],
    name: 'עוף',
    url: 'https://example.com/chicken',
  }
  expect(linkedRecipe(recipe, 3).ingredients!.map((i) => i.quantity)).toEqual([1200, 1])
})

it('every starter dish comes with a recipe', async () => {
  await importSeedLibrary(HOME)
  const dishes = await db.dishes.toArray()
  expect(dishes.length).toBeGreaterThan(70)
  expect(dishes.filter((d) => !d.recipe || d.recipe.steps.length < 4).map((d) => d.name)).toEqual([])
})
