import { describe, expect, it } from 'vitest'
import { aggregate, buildShoppingList, compareQuantities, dishPortions, formatQuantity, targetServingsFor } from './shopping'
import type { Component, CookSession, Dish, Ingredient } from '../types'

function ing(overrides: Partial<Ingredient> = {}): Ingredient {
  return { name: 'בצל', quantity: 1, unit: "יח'", is_scalable: true, aisle: 'ירקות', ...overrides }
}

function dish(overrides: Partial<Dish> = {}): Dish {
  return {
    id: 'd1',
    household_id: 'h',
    updated_at: '',
    deleted_at: null,
    name: 'מנה',
    prep_time_minutes: 40,
    effort: 'בינוני',
    tags: [],
    base_servings: 2,
    fixed_servings: null,
    max_cover_days: 2,
    ingredients: [],
    is_active: true,
    is_excluded: false,
    image_url: null,
    created_by: null,
    ...overrides,
  }
}

function session(overrides: Partial<CookSession> = {}): CookSession {
  return {
    id: 's1',
    household_id: 'h',
    updated_at: '',
    deleted_at: null,
    week_plan_id: 'w1',
    cook_date: '2026-08-16',
    source_type: 'dish',
    dish_id: 'd1',
    protein_id: null,
    carb_id: null,
    veg_id: null,
    covers_days: 1,
    servings: 2 * (overrides.covers_days ?? 1),
    estimated_minutes: 40,
    is_locked: false,
    is_cooked: false,
    note: null,
    covered_dates: null,
    ...overrides,
  }
}

describe('targetServingsFor — FR-7.2', () => {
  it('cooks for the guests one session was set to', () => {
    expect(targetServingsFor({ covers_days: 2, servings: 12 }, 2, null)).toBe(12)
    expect(targetServingsFor({ covers_days: 2, servings: 12 }, 2, 8)).toBe(8)
  })

  it('multiplies diners by covered days', () => {
    expect(targetServingsFor({ covers_days: 3 }, 2, null)).toBe(6)
  })

  it('lets fixed_servings override the diner maths (FR-1.5 / EC-17)', () => {
    expect(targetServingsFor({ covers_days: 1 }, 1, 8)).toBe(8)
    expect(targetServingsFor({ covers_days: 3 }, 2, 8)).toBe(8)
  })
})

describe('buildShoppingList — scaling', () => {
  describe('a dish whose amounts cover all its days', () => {
    const chicken = (quantity: number, max_cover_days: number, covers_days: number, more: Partial<CookSession> = {}) =>
      buildShoppingList({
        sessions: [session({ covers_days, ...more })],
        dishes: new Map([['d1', dish({ max_cover_days, ingredients: [ing({ name: 'עוף', quantity, unit: 'גרם' })] })]]),
        components: new Map(),
        diners: 2,
      })[0].quantity_text

    it('buys what the dish says for all its days, or for more', () => {
      expect(chicken(300, 1, 1)).toBe('300 גרם')
      expect(chicken(1000, 2, 2)).toBe('1 ק"ג')
      expect(chicken(900, 3, 3)).toBe('900 גרם')
      // More days than the dish is set for buy more, in proportion.
      expect(chicken(300, 1, 2)).toBe('600 גרם')
      expect(chicken(1000, 2, 3)).toBe('1.5 ק"ג')
    })

    it('takes a share for fewer days, and more for more people', () => {
      expect(chicken(1000, 2, 1)).toBe('500 גרם')
      expect(chicken(300, 3, 3, { servings: 12 })).toBe('600 גרם')
    })

    it('leaves a fixed amount as it is', () => {
      expect(dishPortions(dish({ fixed_servings: 8, max_cover_days: 3 }), { covers_days: 1 }, 2)).toEqual({ target: 8, base: 2 })
    })
  })

  it('scales 500g for 2 people up to 1.5kg for 6', () => {
    const d = dish({
      base_servings: 2,
      max_cover_days: 1,
      ingredients: [ing({ name: 'בשר', quantity: 500, unit: 'גרם', aisle: 'בשר ודגים' })],
    })
    const items = buildShoppingList({
      sessions: [session({ servings: 6 })],
      dishes: new Map([['d1', d]]),
      components: new Map(),
      diners: 2,
    })
    expect(items).toHaveLength(1)
    expect(items[0].quantity_text).toBe('1.5 ק"ג')
  })

  it('leaves non-scalable ingredients alone (FR-7.3)', () => {
    const d = dish({
      base_servings: 2,
      ingredients: [
        ing({ name: 'מלח', quantity: 1, unit: 'כפית', is_scalable: false, aisle: 'תבלינים' }),
      ],
    })
    const items = buildShoppingList({
      sessions: [session({ covers_days: 3 })],
      dishes: new Map([['d1', d]]),
      components: new Map(),
      diners: 2,
    })
    expect(items[0].quantity_text).toBe('1 כפית')
  })

  it('merges the same ingredient across two sessions (FR-7.4)', () => {
    const a = dish({ id: 'a', max_cover_days: 1, ingredients: [ing({ quantity: 1 })] })
    const b = dish({ id: 'b', max_cover_days: 1, ingredients: [ing({ quantity: 2 })] })
    const items = buildShoppingList({
      sessions: [
        session({ id: 's1', dish_id: 'a' }),
        session({ id: 's2', dish_id: 'b' }),
      ],
      dishes: new Map([
        ['a', a],
        ['b', b],
      ]),
      components: new Map(),
      diners: 2,
    })
    expect(items).toHaveLength(1)
    expect(items[0].quantity_text).toBe("3 יח'")
  })

  it('converts kg and g into one line', () => {
    const items = aggregate([
      {
        ingredient: ing({ name: 'חזה עוף', quantity: 500, unit: 'גרם', aisle: 'בשר ודגים' }),
        targetServings: 2,
        baseServings: 2,
      },
      {
        ingredient: ing({ name: 'חזה עוף', quantity: 1, unit: 'ק"ג', aisle: 'בשר ודגים' }),
        targetServings: 2,
        baseServings: 2,
      },
    ])
    expect(items).toHaveLength(1)
    expect(items[0].quantity_text).toBe('1.5 ק"ג')
  })

  it('keeps non-convertible units on separate lines under the same name (EC-11)', () => {
    const items = aggregate([
      {
        ingredient: ing({ name: 'עגבניות', quantity: 3, unit: "יח'" }),
        targetServings: 2,
        baseServings: 2,
      },
      {
        ingredient: ing({ name: 'עגבניות', quantity: 400, unit: 'גרם' }),
        targetServings: 2,
        baseServings: 2,
      },
    ])
    expect(items).toHaveLength(2)
    expect(items.every((i) => i.name === 'עגבניות')).toBe(true)
  })

  it('keeps an ingredient with no quantity without breaking aggregation (EC-9)', () => {
    const items = aggregate([
      {
        ingredient: ing({ name: 'פטרוזיליה', quantity: null, unit: null }),
        targetServings: 6,
        baseServings: 2,
      },
    ])
    expect(items).toHaveLength(1)
    expect(items[0].quantity_text).toBe('')
  })

  it('counts pieces when an amount has no unit, and scales them', () => {
    const line = (quantity: number, unit: Ingredient['unit']) => ({
      ingredient: ing({ name: 'בצל', quantity, unit }),
      targetServings: 4,
      baseServings: 2,
    })
    expect(aggregate([line(3, null)])[0].quantity_text).toBe("6 יח'")
    expect(aggregate([line(3, null), line(1, "יח'")]).map((i) => i.quantity_text)).toEqual(["8 יח'"])
  })

  it('leaves out rows with no name and amounts below zero', () => {
    const line = (name: string, quantity: number) => ({
      ingredient: ing({ name, quantity, unit: 'גרם' }),
      targetServings: 2,
      baseServings: 2,
    })
    const items = aggregate([line('  ', 100), line('עוף', -500)])
    expect(items.map((i) => [i.name, i.quantity_text])).toEqual([['עוף', '']])
  })

  it('makes one line of two names for the same thing, under the plainer one', () => {
    const rice = (name: string) => ({
      ingredient: ing({ name, quantity: 3, unit: 'כוס' }),
      targetServings: 2,
      baseServings: 2,
    })
    for (const names of [['אורז לבן', 'אורז'], ['אורז', 'אורז לבן']]) {
      expect(aggregate(names.map(rice)).map((i) => [i.name, i.quantity_text])).toEqual([['אורז', '6 כוסות']])
    }
  })

  it('makes one line of singular and plural', () => {
    const line = (name: string) => ({ ingredient: ing({ name, quantity: 2 }), targetServings: 2, baseServings: 2 })
    const items = aggregate([line('קישוא'), line('קישואים')])
    expect(items).toHaveLength(1)
    expect(items[0].quantity_text).toBe("4 יח'")
  })

  it('sums the parts of a combo session', () => {
    const comp = (id: string, name: string): Component => ({
      id,
      household_id: 'h',
      updated_at: '',
      deleted_at: null,
      name,
      type: 'protein',
      prep_time_minutes: 25,
      base_servings: 2,
      ingredients: [ing({ name, quantity: 200, unit: 'גרם' })],
      is_active: true,
      is_excluded: false,
    })
    const items = buildShoppingList({
      sessions: [
        session({
          source_type: 'combo',
          dish_id: null,
          protein_id: 'p',
          carb_id: 'c',
          veg_id: null,
          covers_days: 2,
        }),
      ],
      dishes: new Map(),
      components: new Map([
        ['p', comp('p', 'חזה עוף')],
        ['c', comp('c', 'אורז')],
      ]),
      diners: 2,
    })
    expect(items).toHaveLength(2)
    // 200g at base 2 scaled to 4 servings = 400g
    expect(items[0].quantity_text).toBe('400 גרם')
  })

  it('gives stable match keys so "bought" ticks survive a regeneration', () => {
    const first = aggregate([
      { ingredient: ing({ name: 'עגבניות' }), targetServings: 2, baseServings: 2 },
    ])
    const second = aggregate([
      { ingredient: ing({ name: ' עגבניות ' }), targetServings: 6, baseServings: 2 },
    ])
    expect(first[0].match_key).toBe(second[0].match_key)
  })
})

describe('compareQuantities', () => {
  it.each([
    ['900 גרם', '1.5 ק"ג', 600],
    ['1.5 ק"ג', '900 גרם', -600],
    ['1000 גרם', '1 ק"ג', 0],
    ['500 מ"ל', '1 ליטר', 500],
    ['3 כוס', '3 כוסות', 0],
    ['1 כף', '2 כפות', 1],
    ["2 יח'", "10 יח'", 8],
  ])('%s to %s', (a, b, more) => expect(compareQuantities(a, b)).toBe(more))

  it.each([
    ['', '300 גרם'],
    ['300 גרם', ''],
    ["2 יח'", '300 גרם'],
    ['קצת', '300 גרם'],
  ])('"%s" and "%s" can\'t be compared', (a, b) => expect(compareQuantities(a, b)).toBeNull())
})

describe('formatQuantity', () => {
  it('promotes large gram and millilitre amounts to kg and litres', () => {
    expect(formatQuantity(1500, 'גרם')).toBe('1.5 ק"ג')
    expect(formatQuantity(900, 'גרם')).toBe('900 גרם')
    expect(formatQuantity(2000, 'מ"ל')).toBe('2 ליטר')
  })
})
