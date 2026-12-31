/**
 * "What can I make with what's already in the fridge?" — matches the
 * household's dish library against a free-text list of things currently on
 * hand (leftovers, open ingredients, whatever). Pure and local.
 */
import { stem } from './hebrewStem'
import { normaliseName } from './shopping'
import type { Dish } from '../types'

export interface FridgeMatch {
  dish: Dish
  covered: number
  total: number
  missing: string[]
}

/** How much of it there is or what state it's in, which says nothing about what it is: "שאריות עוף" is chicken. */
const AMOUNT_WORDS = new Set([
  'שאריות', 'שארית', 'חצי', 'רבע', 'קצת', 'מעט', 'כמה', 'של', 'עודף', 'פתוח', 'פתוחה', 'פתוחים', 'פתוחות',
  'חבילה', 'חבילת', 'קופסה', 'קופסת', 'קופסא', 'קופסאת', 'שקית', 'צנצנת', 'בקבוק', 'קרטון', 'חתיכת', 'חתיכות',
])
const isAmount = (word: string) => AMOUNT_WORDS.has(word) || /^[\d.,/½¼¾]+%?$/.test(word)

const stems = (name: string) => {
  const words = name.split(/[\s()]+/).filter(Boolean)
  const product = words.filter((w) => !isAmount(w))
  return (product.length ? product : words).map(stem)
}

/** A cut comes before what it's cut from: "חזה עוף" is still chicken, where "פריכיות אורז" isn't rice. */
const CUTS = new Set(
  ['חזה', 'פילה', 'סטייק', 'ירך', 'ירכי', 'כרעי', 'שוקי', 'כנפי', 'קוביות', 'פרוסות', 'נתחי', 'שן', 'שיני', 'ראש', 'עלי', 'צרור'].map(stem),
)
const whatItIs = (words: string[]) => words.find((w) => !CUTS.has(w)) ?? words[0]

/**
 * Words that make another product of the word beside them: tomato paste isn't
 * tomatoes, and a תפוח אדמה isn't an apple. A name that has one only matches a
 * name that has it too.
 */
const OTHER_PRODUCT = new Set(
  [
    'רסק', 'ציר', 'אבקת', 'אבקה', 'מרק', 'רוטב', 'קטשופ', 'ממרח', 'מחית', 'ריבת', 'חמאת', 'שמן', 'חומץ', 'מיץ',
    'קמח', 'פירורי', 'אטריות', 'תבלין', 'תבליני', 'אדמה', 'קוקוס', 'סויה', 'מיובש', 'מיובשת', 'מיובשים', 'מיובשות',
    'חמוץ', 'חמוצה', 'חמוצים', 'נגטס', 'נאגטס', 'נקניק', 'נקניקיות',
  ].map(stem),
)
/** The same, for a word that only does it to one other: a green bean is another thing, a green pepper isn't. */
const OTHER_PAIR: [string, string][] = [
  ['פלפל', 'שחור'],
  ['פלפל', 'אנגלי'],
  ['בצל', 'ירוק'],
  ['שעועית', 'ירוקה'],
].map(([a, b]) => [stem(a), stem(b)])

const otherProduct = (words: string[]) =>
  [
    ...words.filter((w) => OTHER_PRODUCT.has(w)),
    ...OTHER_PAIR.filter((pair) => pair.every((w) => words.includes(w))).map((pair) => pair[1]),
  ]
    .sort()
    .join('|')

/**
 * Whether the fridge covers an ingredient. Word by word on stems, either
 * way round: "עגבניות" in the fridge covers "עגבניה", "עוף" covers "חזה
 * עוף", and "בצל סגול" covers a plain "בצל". The old substring test stays
 * as a fallback for names that run together differently.
 *
 * `strict` is for the shopping list, where a wrong match means coming home
 * without something. In Hebrew what a thing is comes first, so there a shorter
 * fridge name only counts when it's what the ingredient is ("פלפלים" for "פלפל
 * אדום"), not when it describes it ("עוף" for "חזה עוף"), and a longer one only
 * when it is the ingredient ("בצל סגול" for "בצל"), not something made of it
 * ("פריכיות אורז" for "אורז").
 */
function haveIt(ingredientName: string, fridge: string[], strict = false): boolean {
  // "בשר/עוף": either will do.
  return normaliseName(ingredientName)
    .split('/')
    .map((n) => n.trim())
    .filter(Boolean)
    .some((name) => {
      const nameStems = stems(name)
      const within = (inner: string[], outer: string[]) =>
        inner.length > 0 && inner.every((s) => outer.includes(s))
      return fridge.some((f) => {
        const fridgeStems = stems(f)
        if (otherProduct(nameStems) !== otherProduct(fridgeStems)) return false
        if (within(nameStems, fridgeStems)) return !strict || nameStems.includes(whatItIs(fridgeStems))
        if (within(fridgeStems, nameStems)) return !strict || fridgeStems.includes(nameStems[0])
        return !strict && (name.includes(f) || f.includes(name))
      })
    })
}

/**
 * What was typed into the fridge as separate items: the field invites a list
 * ("שאריות עוף, עגבניות, חצי בצל"). A comma between two digits is a decimal
 * one ("חלב 3,5%"). Leaves out what's there already, and anything typed twice.
 */
export function newFridgeItems(typed: string, have: string[]): string[] {
  const seen = new Set(have.map(normaliseName))
  return typed
    .split(/(?<!\d),|,(?!\d)|[،;\n]/)
    .map((part) => part.trim())
    .filter((part) => {
      const key = normaliseName(part)
      if (!key || seen.has(key)) return false
      seen.add(key)
      return true
    })
}

/**
 * The shopping list's items split into what still has to be bought and what
 * the fridge already has, by a stricter match than the dish suggestions use.
 * Rows typed in by hand move too: they used to stay put on the theory that
 * they were added on purpose, but a "חזה עוף" on the list while there's
 * חזה עוף in the fridge reads as the feature not working.
 */
export function splitByFridge<T extends { name: string }>(
  items: T[],
  fridgeItemNames: string[],
): { toBuy: T[]; atHome: T[] } {
  const fridge = fridgeItemNames.map(normaliseName).filter(Boolean)
  const toBuy: T[] = []
  const atHome: T[] = []
  for (const item of items) {
    if (haveIt(item.name, fridge, true)) atHome.push(item)
    else toBuy.push(item)
  }
  return { toBuy, atHome }
}

/**
 * Ranks active dishes by how much of their ingredient list is already on
 * hand. Only a dish whose *main* ingredient (Ingredient.is_main) is in the
 * fridge counts — having the onion for a salmon dish isn't a reason to
 * suggest it. A dish with no mains marked never matches. Sorted by coverage
 * fraction first (100% — "you can make this right now" — floats to the top
 * regardless of how long the ingredient list is), then by raw count.
 */
export function matchDishesToFridge(dishes: Dish[], fridgeItemNames: string[]): FridgeMatch[] {
  const fridge = fridgeItemNames.map(normaliseName).filter(Boolean)
  if (fridge.length === 0) return []

  const matches: FridgeMatch[] = []
  for (const dish of dishes) {
    if (dish.deleted_at || !dish.is_active || dish.is_excluded) continue
    const ingredients = dish.ingredients.filter((ing) => ing.name.trim())
    if (!ingredients.some((ing) => ing.is_main && haveIt(ing.name, fridge))) continue

    const missing: string[] = []
    let covered = 0
    for (const ing of ingredients) {
      if (haveIt(ing.name, fridge)) covered++
      else missing.push(ing.name)
    }
    matches.push({ dish, covered, total: ingredients.length, missing })
  }

  return matches.sort((a, b) => {
    const fracDiff = b.covered / b.total - a.covered / a.total
    if (Math.abs(fracDiff) > 1e-9) return fracDiff
    return b.covered - a.covered
  })
}

/** Only dishes with nothing missing — "you can cook this right now, as-is". */
export function fullMatchesOnly(matches: FridgeMatch[]): FridgeMatch[] {
  return matches.filter((m) => m.covered === m.total)
}
