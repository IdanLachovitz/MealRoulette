/**
 * Which ingredients a bigger pot needs more of. Food does; seasoning (lemon,
 * garlic, herbs, spices, oil, soy sauce) keeps the amount written on the dish,
 * for any number of days or people.
 *
 * Worked out from the name whenever an amount is needed, and never stored: it
 * holds for dishes that are already there, and both phones agree. A name it
 * doesn't know is food, since buying a little too much beats running out.
 */
import { stem, stemWords } from './hebrewStem'
import type { Ingredient } from '../types'

const stems = (names: string) => names.split(' ').map(stem)

const SEASONING = new Set(
  stems(
    'לימון ליים שום גינגר זנגביל ' +
      'פטרוזיליה כוסברה שמיר נענע בזיליקום בזיל רוזמרין טימין תימין אורגנו אוריגנו דפנה עירית מרווה טרגון מיורן ' +
      'מלח פפריקה כמון כורכום קארי זעתר סומק סומאק קינמון בהרט צילי תבלין הל ציפורן זעפרן מוסקט קצח אניס קאיין קייאן חוואיג שאטה וניל ' +
      'שמן חומץ מים ' +
      'סויה טריאקי סילאן דבש חרדל חריסה טבסקו',
  ),
)

/** A sauce is only seasoning when it's one of these: רוטב עגבניות is the dish itself. */
const SAUCES = new Set(stems('סויה טריאקי סילאן דבש חרדל טבסקו צילי'))

/**
 * Two words that mean another thing than the first one says, or than the second
 * says after a word that's skipped: a פלפל is a vegetable, and אבקת מרק isn't soup.
 */
const PAIRS = new Set(
  [
    'פלפל שחור', 'פלפל לבן', 'פלפל אנגלי', 'פלפל קאיין', 'פלפל קייאן', 'פלפל צילי',
    'פלפל חריף', 'פלפל גרוס', 'שורש גינגר', 'שורש כורכום', 'אגוז מוסקט',
    'כוכב אניס', 'כוכבי אניס', 'גרם מסאלה', 'גראם מסאלה', 'ראס אל', 'עשבי תיבול', 'שבבי צילי', 'פתיתי צילי', 'תמצית וניל',
    'אבקת מרק', 'קוביית מרק', 'קוביות מרק', 'אבקת ציר', 'אבקת בצל',
  ].map((pair) => stems(pair).join(' ')),
)

/** Says which part, form or how much of it, and the thing itself comes next. */
const BEFORE = new Set(
  stems(
    'מיץ קליפה קליפת קליפות גרידה גרידת שן שיני שיניים ראש ראשי עלה עלי צרור צרורות חבילה חבילת אבקה אבקת ענף ענפי גבעול גבעולי ' +
      'זרעי גרגירי גרגרי מקל מקלות תערובת חצי רבע מעט קצת קורט קמצוץ חופן כף כפית כפות כפיות',
  ),
)

function oneIsSeasoning(name: string): boolean {
  let words = stemWords(name.replace(/[-־,]/g, ' '))
  for (;;) {
    if (!words.length) return false
    if (PAIRS.has(words.slice(0, 2).join(' '))) return true
    if (!BEFORE.has(words[0]) && !/^[\d.½¼¾⅓⅔]+$/.test(words[0])) break
    words = words.slice(1)
  }
  if (words[0] === stem('רוטב')) return words.length > 1 && SAUCES.has(words[1])
  return SEASONING.has(words[0])
}

/**
 * Whole words, on their stems. In Hebrew what a thing is comes first, so that
 * word decides: לחם שום is bread. "שמן/חמאה" is only seasoning if both are.
 */
export function isSeasoning(name: string): boolean {
  const options = name.split('/').filter((n) => n.trim())
  return options.length > 0 && options.every(oneIsSeasoning)
}

/** The one rule for what grows with the days and the people. The starter library also marks a few by hand. */
export const scales = (ingredient: Pick<Ingredient, 'name' | 'is_scalable'>): boolean =>
  ingredient.is_scalable && !isSeasoning(ingredient.name)

/** An ingredient's amount in a dish made `factor` times as big. Not rounded. */
export function scaledQuantity(
  ingredient: Pick<Ingredient, 'name' | 'is_scalable' | 'quantity'>,
  factor: number,
): number | null {
  return ingredient.quantity !== null && scales(ingredient) ? ingredient.quantity * factor : ingredient.quantity
}
