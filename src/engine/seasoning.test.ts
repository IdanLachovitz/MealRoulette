import { describe, expect, it } from 'vitest'
import seedData from '../db/seed-data.json'
import { cookIngredients } from '../screens/AiRecipeSheet'
import { isSeasoning } from './seasoning'
import { buildShoppingList } from './shopping'
import type { CookSession, Dish, Ingredient } from '../types'

describe('isSeasoning', () => {
  it.each([
    ...['לימון', 'לימונים', 'ליים', 'מיץ לימון', 'מיץ לימון טרי', 'קליפת לימון', 'גרידת לימון'],
    ...['שום', 'שיני שום', 'שן שום', 'ראש שום', 'שום כתוש', 'שום (2 שיני)', '2 שיני שום', 'אבקת שום'],
    ...['ג׳ינג׳ר', "ג'ינג'ר", 'גינגר', "שורש ג'ינג'ר"],
    ...['פטרוזיליה', 'צרור פטרוזיליה', 'כוסברה', 'כוסברה טרייה', 'שמיר', 'נענע', 'בזיליקום', 'עלי בזיליקום', 'רוזמרין', 'טימין', 'אורגנו', 'עלי דפנה'],
    ...['מלח', 'מלח גס', 'פלפל שחור', 'פלפל שחור גס', 'פפריקה', 'פפריקה חריפה', 'כמון', 'כורכום', 'קארי', 'אבקת קארי', 'זעתר', 'סומק', 'קינמון', 'בהרט'],
    ...["צ'ילי", 'צ׳ילי', 'תבלין אורז צהוב', 'תבלינים לקבב', 'תערובת תבלינים', 'תערובת תבלינים פחיטה'],
    ...['שמן', 'שמן זית', 'שמן שומשום', 'חומץ', 'חומץ בלסמי', 'מים', 'מים רותחים', 'אבקת מרק', 'אבקת מרק עוף'],
    ...['פלפל חריף', 'פלפלים חריפים', 'פלפל גרוס', 'קייאן', 'פלפל קייאן', 'חריסה', 'טבסקו', 'רוטב טבסקו'],
    ...["רוטב צ'ילי", "רוטב צ'ילי מתוק", 'רוטב צ׳ילי מתוק', 'חבילת כוסברה'],
    ...['סויה', 'רוטב סויה', 'טריאקי', 'רוטב טריאקי', 'סילאן', 'דבש', 'חרדל'],
  ])('%s keeps its amount', (name) => expect(isSeasoning(name)).toBe(true))

  it.each([
    ...['בצל', 'בצל ירוק', 'פלפל', 'פלפל אדום', 'פלפלים', 'עגבניות', 'רסק עגבניות', 'רוטב עגבניות'],
    ...['שמנת', 'שמנת מתוקה', 'ציר ירקות', 'פסטו', 'טחינה', 'רוטב טחינה ירוק', 'מיונז', 'סוכר', 'קמח', 'ביצה', 'ביצים'],
    ...['שומשום', 'לחם שום', 'חמאת שום', 'חזה עוף בלימון', 'פילה סלמון בלימון', 'עוף בדבש'],
    ...['שורש פטרוזיליה', 'שורש סלרי', 'עלים למילוי', 'עלי רוקט', 'ראש כרוב', 'מיץ תפוזים', 'אבקת סוכר', 'תערובת אגוזים'],
    ...['חבילת פסטה', 'חבילה', 'פולי סויה', 'חלב סויה', 'מרק עוף', 'שמן/חמאה', 'משהו לא מוכר', 'רוטב', 'צרור', ''],
  ])('%s grows', (name) => expect(isSeasoning(name)).toBe(false))
})

const ing = (name: string, quantity: number, unit: Ingredient['unit']): Ingredient => ({
  name,
  quantity,
  unit,
  is_scalable: true,
  aisle: 'אחר',
})

it('doubles the food and not the seasoning, the same on the recipe and the shopping list', () => {
  const dish = {
    id: 'd',
    base_servings: 2,
    fixed_servings: null,
    max_cover_days: 1,
    ingredients: [
      ing('עוף', 300, 'גרם'),
      ing('אורז', 1, 'כוס'),
      ing('בצל', 1, "יח'"),
      ing('שום', 3, "יח'"),
      ing('לימון', 2, "יח'"),
      ing('כמון', 1, 'כפית'),
    ],
  } as Dish
  const cook = { source_type: 'dish', dish_id: 'd', covers_days: 2, servings: 4, deleted_at: null } as CookSession
  const list = buildShoppingList({ sessions: [cook], dishes: new Map([['d', dish]]), components: new Map(), diners: 2 })
  const bought = list.map((i) => [i.name, i.quantity_text])
  expect(bought).toEqual([
    ['עוף', '600 גרם'],
    ['אורז', '2 כוסות'],
    ['בצל', "2 יח'"],
    ['שום', "3 יח'"],
    ['לימון', "2 יח'"],
    ['כמון', '1 כפית'],
  ])
  expect(cookIngredients(dish, cook).map((i) => [i.name, i.amount])).toEqual(bought)
})

/**
 * Where the starter library's hand-set marks and the rule disagree. A mark of
 * "doesn't scale" still counts, so these keep their amount as before; nothing
 * the library scales is taken for seasoning.
 */
it('differs from the starter library only where expected', () => {
  const all = [...seedData.dishes, ...seedData.components].flatMap((d) => d.ingredients)
  const names = (differs: (i: (typeof all)[number]) => boolean) => [...new Set(all.filter(differs).map((i) => i.name))].sort()
  expect(names((i) => i.is_scalable && isSeasoning(i.name))).toEqual([])
  expect(names((i) => !i.is_scalable && !isSeasoning(i.name))).toEqual([
    'דפי נורי',
    'קורנפלור',
    'רוטב בורגר',
    'רסק עגבניות חריף',
  ])
})
