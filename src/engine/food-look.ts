/**
 * How a component of a built meal looks on the plate.
 *
 * Components have no photos (a "קוסקוס" row is a name, a prep time and
 * ingredients), yet the plate should show a served meal, not three labels.
 * So the food is drawn (components/FoodPile.tsx), and this file decides what
 * to draw for a name: a shape (a mound of grains, cubes in gravy, a chopped
 * salad…) and its colours. It's a pure lookup, kept apart from the drawing
 * so the matching can be unit-tested like the rest of the engine.
 *
 * The rules are checked in order and the first match wins, so the specific
 * comes before the general: "אטריות אורז" is noodles before "אורז" makes it
 * rice, and "סלט קייסר" gets its croutons before "סלט" makes it plain
 * leaves. A name that matches nothing still gets a sensible picture for its
 * type, so a component the user adds never leaves a hole on the plate.
 */
import type { ComponentType } from '../types'

export type FoodShape =
  | 'grains' // rice: a mound of small long grains
  | 'pearls' // couscous, ptitim: a mound of small round ones
  | 'mound' // mash, polenta: one smooth scoop
  | 'noodles' // pasta, rice noodles: a tangle of strands
  | 'sticks' // chips, green beans
  | 'chunks' // roast potatoes: irregular pieces
  | 'cubes' // meat cubes in gravy
  | 'fillet' // chicken breast, salmon: a couple of whole pieces
  | 'cutlet' // schnitzel: one big breaded piece
  | 'logs' // kebab, sausages
  | 'crumbs' // minced meat, tuna: a crumbly heap
  | 'florets' // broccoli
  | 'leaves' // leafy salads, bok choy
  | 'peas' // peas, chickpeas: little balls, usually in a sauce
  | 'slices' // beet carpaccio: thin overlapping discs
  | 'chopped' // cucumber, tomato and onion salad

export type FoodGarnish = 'butter' | 'herbs' | 'croutons' | 'burrata' | 'lemon' | 'garlic' | 'feta' | 'drizzle'

export interface FoodLook {
  shape: FoodShape
  /** The food's own colour, with a darker and a lighter version for depth. */
  base: string
  shade: string
  light: string
  /** A second colour mixed in (sweet potato among the potatoes). */
  accent?: string
  /** A sauce the food sits in. */
  sauce?: string
  /** Grill marks, or the pale lines on a piece of salmon. */
  marks?: string
  /** How big a single grain or stick is; 1 is the default. */
  size?: number
  garnish?: FoodGarnish
}

const GREENS = { base: '#6fae45', shade: '#3f7d2b', light: '#a5d477' }
const RED_SAUCE = '#c23b2a'

const RULES: { words: string[]; look: FoodLook }[] = [
  // ---- proteins
  { words: ['שניצל'], look: { shape: 'cutlet', base: '#dda043', shade: '#a96a22', light: '#f3cf7f', garnish: 'lemon' } },
  { words: ['בשר טחון', 'טחון'], look: { shape: 'crumbs', base: '#7d4a31', shade: '#4f2c1c', light: '#a87352' } },
  { words: ['קבב', 'קציצ'], look: { shape: 'logs', base: '#73402a', shade: '#452113', light: '#a0633f', marks: '#2a1208' } },
  { words: ['נקניק'], look: { shape: 'logs', base: '#c9583f', shade: '#8f3524', light: '#f09a80' } },
  { words: ['סלמון', 'דג'], look: { shape: 'fillet', base: '#f28f6b', shade: '#c9613f', light: '#ffc4a8', marks: '#ffe1d2' } },
  { words: ['טונה'], look: { shape: 'crumbs', base: '#dcbfa6', shade: '#b08e72', light: '#f3e2d3' } },
  { words: ['פרגי'], look: { shape: 'fillet', base: '#cf8e47', shade: '#935720', light: '#ecbd80', marks: '#4a260e' } },
  { words: ['עוף', 'הודו'], look: { shape: 'fillet', base: '#e6bd7e', shade: '#b07c3e', light: '#f8e0b4', marks: '#6b3f1d' } },
  { words: ['בשר', 'גולש', 'אסאדו', 'צלי'], look: { shape: 'cubes', base: '#8a4b2f', shade: '#522716', light: '#b97450', sauce: '#6e3a1c' } },
  // ---- carbs
  { words: ['אטריות', 'נודלס'], look: { shape: 'noodles', base: '#f1ead6', shade: '#c9bea0', light: '#fffaf0' } },
  { words: ['פסטה', 'ספגטי', 'מקרוני'], look: { shape: 'noodles', base: '#f0d27a', shade: '#c39c3c', light: '#fbe9ad' } },
  { words: ['אורז צהוב'], look: { shape: 'grains', base: '#f1cf55', shade: '#c79b25', light: '#fbe793' } },
  { words: ['אורז'], look: { shape: 'grains', base: '#f6f3ea', shade: '#cfc9b8', light: '#ffffff' } },
  { words: ['קוסקוס', 'קינואה', 'בורגול'], look: { shape: 'pearls', base: '#ecd28f', shade: '#c09c4f', light: '#f9e9bd', size: 0.65 } },
  { words: ['פתיתים'], look: { shape: 'pearls', base: '#efd9a0', shade: '#c4a056', light: '#fbeecb' } },
  { words: ['פירה'], look: { shape: 'mound', base: '#f3e3a6', shade: '#cdb56a', light: '#fff7d6', garnish: 'butter' } },
  { words: ['פולנטה'], look: { shape: 'mound', base: '#f2c84b', shade: '#c7961f', light: '#fce38b', garnish: 'herbs' } },
  { words: ["צ'יפס", 'ציפס', 'צ׳יפס'], look: { shape: 'sticks', base: '#ecbc4a', shade: '#b47f1c', light: '#f9df8c', size: 1.4 } },
  { words: ['תפו"א', 'תפו״א', 'תפוח אדמה', 'תפוחי אדמה', 'בטטה'], look: { shape: 'chunks', base: '#e4b65c', shade: '#a06a25', light: '#f6d994', accent: '#e07f3c' } },
  // ---- vegetables
  { words: ['ברוקולי', 'כרובית'], look: { shape: 'florets', base: '#4f9a3d', shade: '#2c6a25', light: '#86c768', accent: '#b4d68a', garnish: 'garlic' } },
  { words: ['שעועית'], look: { shape: 'sticks', base: '#5c9d3f', shade: '#366d24', light: '#93cb70', sauce: RED_SAUCE } },
  { words: ['אפונה'], look: { shape: 'peas', base: '#6fb24a', shade: '#44832c', light: '#b0e08f', sauce: RED_SAUCE } },
  { words: ['חומוס', 'עדשים'], look: { shape: 'peas', base: '#dcbb78', shade: '#a98644', light: '#f2dcab' } },
  { words: ['קייסר'], look: { shape: 'leaves', ...GREENS, garnish: 'croutons' } },
  { words: ['בוראטה', 'מוצרלה'], look: { shape: 'leaves', ...GREENS, garnish: 'burrata' } },
  { words: ['סלק'], look: { shape: 'slices', base: '#93204f', shade: '#5c0e30', light: '#c0537f', garnish: 'feta' } },
  { words: ['מלפפון', 'עגבני', 'קצוץ', 'ישראלי'], look: { shape: 'chopped', base: '#cfe6a8', shade: '#4f8f3a', light: '#eef8d9', accent: '#d8402f' } },
  { words: ['רוטב ירוק'], look: { shape: 'leaves', ...GREENS, garnish: 'drizzle' } },
  { words: ['חסה', 'סלט', 'עלי', 'בוק', 'תרד', 'כרוב'], look: { shape: 'leaves', ...GREENS } },
]

/** What to draw for a name that says nothing: something typical of its type. */
const BY_TYPE: Record<ComponentType, FoodLook> = {
  protein: RULES.find((r) => r.words.includes('גולש'))!.look,
  carb: RULES.find((r) => r.words.includes('אורז'))!.look,
  veg: RULES.find((r) => r.words.includes('חסה'))!.look,
}

export function foodLook(name: string, type: ComponentType): FoodLook {
  for (const rule of RULES) {
    if (rule.words.some((w) => name.includes(w))) return rule.look
  }
  return BY_TYPE[type]
}

/**
 * One name for a whole built meal, from the names of its parts: what its
 * photo is kept under (services/comboPhotos.ts), and how the plate tells
 * that a photo belongs to what's on it right now.
 */
export function mealKey(names: string[]): string {
  return names.join(' + ')
}
