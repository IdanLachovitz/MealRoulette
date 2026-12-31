/**
 * Names that differ and are still one thing to buy: "אורז" in one dish and
 * "אורז לבן" in another.
 *
 * Closed lists on purpose, rather than "one name contains the other": most
 * added words do make another product (אורז לסושי, בצל סגול, עגבניות שרי), and
 * a wrong merge means coming home without something. Rules, and not the AI, so
 * both phones, online or not, make the same line.
 */
import { stem } from './hebrewStem'

const list = (words: string) => words.split(' ')
/**
 * What a recipe does to a vegetable at home. In the shop it's the same vegetable.
 * טרייה (and so טריות) is there as well as טרי: their stems differ.
 */
const PREP = list('טרי טרייה קצוץ קצוצות חתוך חתוכות פרוס פרוסות קלוף קלופות מגורר מגוררות כתוש שטוף דק גדול גדולות קטן קטנות בינוני בינוניות בקוביות לקוביות בפרוסות לפרוסות')

/** Products, each with the words that add nothing to it. */
const PLAIN: [products: string[], extras: string[]][] = [
  [['אורז'], list('לבן רגיל')],
  [['סוכר'], list('לבן רגיל')],
  [['קמח'], list('לבן רגיל חיטה')],
  [['מלח'], list('דק רגיל שולחן')],
  [['חלב'], list('רגיל טרי')],
  [['ביצה'], list('טרי טרייה גדול גדולות בינוני בינוניות L M חופש')],
  [['שמן זית'], list('איכותי כתית מעולה')],
  [['פלפל שחור'], list('טחון')],
  [['פפריקה'], list('מתוק')],
  [['בשר טחון'], list('בקר טרי מאסה לקבב להמבורגר לקציצות לבולונז')],
  [['חזה עוף', 'פרגיות'], list('טרי טרייה חתוך בקוביות לקוביות ברצועות לרצועות לשניצל')],
  [['אפונה'], list('קפוא ירוק עדין')],
  [['בצל'], [...PREP, ...list('לבן יבש רגיל')]],
  [['תפוח אדמה'], [...PREP, ...list('לבן רגיל לצ׳יפס לפירה')]],
  [['חסה'], [...PREP, 'לסלט']],
  // Not tomatoes: cut ones (קצוצות, מרוסקות) come in a tin.
  [
    [
      'גזר', 'קולרבי', 'קישוא', 'חציל', 'מלפפון', 'בטטה', 'שום', 'פטריות', 'ברוקולי', 'כרובית', 'כרוב', 'סלרי', 'פטרוזיליה', 'כוסברה',
      'שמיר', 'בצל סגול', 'בצל ירוק', 'פלפל', 'פלפל אדום', 'פלפל ירוק', 'פלפל צהוב', 'לימון', 'אבוקדו', 'שעועית ירוקה',
    ],
    PREP,
  ],
]

/** Other names altogether. */
const SAME: [string, string][] = [
  ['תפו"א', 'תפוח אדמה'],
  ['בשר בקר טחון', 'בשר טחון'],
  ['בקר טחון', 'בשר טחון'],
  ['עמילן תירס', 'קורנפלור'],
]

/** Without quote marks (צ'יפס, צ׳יפס) and brackets, each word down to its stem. */
const words = (name: string) =>
  name
    .toLowerCase()
    .replace(/['"׳״`’]/g, '')
    .split(/[\s()]+/)
    .filter(Boolean)
    .map(stem)
const key = (name: string) => words(name).join(' ')

const EXTRAS = new Map(
  PLAIN.flatMap(([products, extras]) => products.map((p) => [key(p), new Set(extras.map(key))] as const)),
)
const OTHER_NAMES = new Map(SAME.map(([from, to]) => [key(from), words(to)]))

/** The same for every name of one product. */
export function productKey(name: string): string {
  const all = words(name)
  // The longest name first: "בצל סגול קצוץ" is a red onion, not an onion.
  for (let n = all.length; n > 0; n--) {
    const start = all.slice(0, n).join(' ')
    const product = OTHER_NAMES.get(start)?.join(' ') ?? start
    const extras = EXTRAS.get(product)
    if (extras && all.slice(n).every((w) => extras.has(w))) return product
  }
  return OTHER_NAMES.get(all.join(' '))?.join(' ') ?? all.join(' ')
}
