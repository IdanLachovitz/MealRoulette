/**
 * Shopping-list maths — FR-7. Pure, like the planner, so the scaling and
 * aggregation rules can be tested directly.
 */
import { productKey } from './sameProduct'
import { scaledQuantity } from './seasoning'
import { unitWord } from './words'
import { UNITS } from '../types'
import type { Aisle, Component, CookSession, Dish, Ingredient, Unit } from '../types'

export interface SourceLine {
  ingredient: Ingredient
  /** How many servings this session needs of this ingredient's parent item. */
  targetServings: number
  baseServings: number
}

export interface AggregatedItem {
  /** Stable identity across regenerations, so "bought" ticks survive. */
  match_key: string
  name: string
  quantity_text: string
  aisle: Aisle
}

/** FR-7.2 — how many servings one cook session has to produce. */
export function targetServingsFor(
  session: Pick<CookSession, 'covers_days'> & Partial<Pick<CookSession, 'servings'>>,
  diners: number,
  fixedServings: number | null,
): number {
  if (fixedServings && fixedServings > 0) return fixedServings
  // What the cook itself says wins: it's what cooking mode scales to, and it
  // carries "guests on Friday" (setSessionDiners in services/week.ts).
  if (session.servings && session.servings > 0) return session.servings
  return Math.max(1, diners) * Math.max(1, session.covers_days)
}

/**
 * How much of a dish one cook makes, against how much its ingredients are for.
 *
 * A dish's amounts are for all the days it lasts (max_cover_days) together: a
 * kilo of chicken in a dish for two days stays a kilo when it's planned for two.
 * Fewer days take their share, and more days than the dish is set for add to it
 * in proportion. Which ingredients go by this is up to `scales` (seasoning.ts):
 * seasoning keeps the amount written on the dish.
 */
export function dishPortions(
  dish: Pick<Dish, 'base_servings' | 'fixed_servings' | 'max_cover_days'>,
  session: Pick<CookSession, 'covers_days'> & Partial<Pick<CookSession, 'servings'>>,
  diners: number,
): { target: number; base: number } {
  const base = Math.max(1, dish.base_servings)
  if (dish.fixed_servings) return { target: dish.fixed_servings, base }
  const days = Math.max(1, dish.max_cover_days)
  const covers = Math.max(1, session.covers_days)
  const perDay = targetServingsFor(session, diners, null) / covers
  return { target: perDay * covers, base: base * days }
}

/** Grams and millilitres are the canonical units we accumulate in. */
const CANONICAL: Partial<Record<Unit, { unit: Unit; factor: number }>> = {
  'ק"ג': { unit: 'גרם', factor: 1000 },
  ליטר: { unit: 'מ"ל', factor: 1000 },
}

function canonicalise(quantity: number, unit: Unit): { quantity: number; unit: Unit } {
  const conv = CANONICAL[unit]
  return conv ? { quantity: quantity * conv.factor, unit: conv.unit } : { quantity, unit }
}

export function normaliseName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase()
}

/** By product, so "קישוא" and "קישואים", or "אורז" and "אורז לבן", are one line to buy. */
export function matchKey(name: string, unit: Unit | null): string {
  return `${productKey(name)}|${unit ?? ''}`
}

/** The key a stored line would get today. Lines saved when keys were made another way keep their tick through this. */
export function currentKey(item: { name: string; match_key: string }): string {
  return matchKey(item.name, (item.match_key.split('|').pop() || null) as Unit | null)
}

/** FR-7.5 — round up to something you can actually buy. */
export function roundForPurchase(quantity: number, unit: Unit): number {
  switch (unit) {
    case 'גרם':
      // Below 1kg round to the nearest 50g up; above, half-kilos.
      return quantity >= 1000
        ? Math.ceil(quantity / 500) * 500
        : Math.ceil(quantity / 50) * 50
    case 'מ"ל':
      return quantity >= 1000 ? Math.ceil(quantity / 500) * 500 : Math.ceil(quantity / 50) * 50
    case "יח'":
      return Math.ceil(quantity)
    default:
      return Math.round(quantity * 100) / 100
  }
}

/** Present grams as kg (and ml as litres) once they get large enough to read better. */
export function formatQuantity(quantity: number, unit: Unit): string {
  const trim = (n: number) => String(Number(n.toFixed(2)))
  if (unit === 'גרם' && quantity >= 1000) return `${trim(quantity / 1000)} ק"ג`
  if (unit === 'מ"ל' && quantity >= 1000) return `${trim(quantity / 1000)} ליטר`
  return `${trim(quantity)} ${unitWord(quantity, unit)}`
}

const UNIT_OF = new Map(UNITS.flatMap((unit) => [1, 2].map((n) => [unitWord(n, unit), unit] as const)))

/** formatQuantity the other way round, in canonical units. Null for a line with no amount. */
function parseQuantity(text: string): { quantity: number; unit: Unit } | null {
  const [, number, word] = text.trim().match(/^(\d+(?:\.\d+)?) (.+)$/) ?? []
  const unit = UNIT_OF.get(word)
  return unit ? canonicalise(Number(number), unit) : null
}

/**
 * How much more `b` is than `a`, two amounts as they're written on the list:
 * above zero for more, below for less, and null when they can't be compared (no
 * amount, or units that don't convert). By the amounts and not the wording, so
 * '1.5 ק"ג' is more than "900 גרם", and "3 כוסות" is what "3 כוס" was.
 */
export function compareQuantities(a: string, b: string): number | null {
  const [from, to] = [parseQuantity(a), parseQuantity(b)]
  if (!from || !to || from.unit !== to.unit) return null
  const more = to.quantity - from.quantity
  return Math.abs(more) < 0.001 ? 0 : more
}

/**
 * FR-7.4 — merge identical ingredients. Same name + convertible unit collapse into
 * one line; units that cannot be converted stay as separate lines under the same name.
 * EC-9: an ingredient with no quantity still appears, and does not break the maths.
 * An amount with no unit ("3 בצל") counts pieces. A row with no name, or an
 * amount of zero or less, is a slip in the editor and never reaches the shop.
 */
export function aggregate(lines: SourceLine[]): AggregatedItem[] {
  interface Bucket {
    name: string
    aisle: Aisle
    unit: Unit | null
    quantity: number
    hasQuantity: boolean
  }
  const buckets = new Map<string, Bucket>()

  for (const line of lines) {
    const { ingredient, targetServings, baseServings } = line
    if (!ingredient.name.trim()) continue
    const hasQuantity = ingredient.quantity != null && ingredient.quantity > 0

    let quantity = 0
    let unit: Unit | null = null
    if (hasQuantity) {
      // FR-7.3 — seasoning does not scale with the number of diners.
      const amount = scaledQuantity(ingredient, targetServings / Math.max(1, baseServings)) as number
      const c = canonicalise(amount, ingredient.unit ?? "יח'")
      unit = c.unit
      quantity = c.quantity
    }

    const key = matchKey(ingredient.name, unit)
    const existing = buckets.get(key)
    if (existing) {
      existing.quantity += quantity
      existing.hasQuantity = existing.hasQuantity || hasQuantity
      // The plainer name fits both: "אורז", not "אורז לבן".
      const name = ingredient.name.trim()
      if (name.split(/\s+/).length < existing.name.split(/\s+/).length) existing.name = name
    } else {
      buckets.set(key, {
        name: ingredient.name.trim(),
        aisle: ingredient.aisle,
        unit,
        quantity,
        hasQuantity,
      })
    }
  }

  return [...buckets.entries()].map(([key, b]) => ({
    match_key: key,
    name: b.name,
    aisle: b.aisle,
    quantity_text:
      b.hasQuantity && b.unit ? formatQuantity(roundForPurchase(b.quantity, b.unit), b.unit) : '',
  }))
}

export interface BuildListInput {
  sessions: CookSession[]
  dishes: Map<string, Dish>
  components: Map<string, Component>
  diners: number
}

/** FR-7.1 — derive the whole list from the active week's cook sessions. */
export function buildShoppingList(input: BuildListInput): AggregatedItem[] {
  const lines: SourceLine[] = []

  for (const session of input.sessions) {
    if (session.deleted_at) continue

    if (session.source_type === 'dish') {
      const dish = session.dish_id ? input.dishes.get(session.dish_id) : undefined
      if (!dish) continue
      const { target, base } = dishPortions(dish, session, input.diners)
      for (const ing of dish.ingredients) {
        lines.push({ ingredient: ing, targetServings: target, baseServings: base })
      }
    } else {
      const ids = [session.protein_id, session.carb_id, session.veg_id]
      const target = targetServingsFor(session, input.diners, null)
      for (const id of ids) {
        const comp = id ? input.components.get(id) : undefined
        if (!comp) continue
        for (const ing of comp.ingredients) {
          lines.push({ ingredient: ing, targetServings: target, baseServings: comp.base_servings })
        }
      }
    }
  }

  return aggregate(lines)
}
