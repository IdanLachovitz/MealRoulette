// How many people a recipe is for: what the app asks for, and what a recipe
// site says. Pure and without Deno, so src/sync/functions.test.ts can test it.

/** The most the app can ask for: 30 people (the dish page's limit) over 4 days (MAX_COVER_DAYS). */
export const MAX_SERVINGS = 120

/** The servings a request asks for. Its ingredients are for all of them, so the steps must be too. */
export function askedServings(v: unknown): number {
  const n = Math.round(Number(v ?? 2))
  return Number.isFinite(n) ? Math.min(MAX_SERVINGS, Math.max(1, n)) : 2
}

const PEOPLE = '(?:סועדים|סועד|מנות|מנה|אנשים|איש|נפשות|servings?|serves|portions?|people|persons?|diners?)(?![א-תa-z])'
const NUMBER = '(?<![\\d.,/])(\\d+(?:\\.\\d+)?)'
/** "4 מנות", "4-6 servings", "ל-4 עד 6 סועדים": the first number, right before the word. */
const BEFORE = new RegExp(`${NUMBER}(?:\\s*(?:[-–־]|עד|to)\\s*\\d+(?:\\.\\d+)?)?[\\s-]*${PEOPLE}`, 'i')
/** "Serves 4", "מנות: 4". */
const AFTER = new RegExp(`(?<![א-תa-z])${PEOPLE}[\\s:]*${NUMBER}(?!\\s*(?:ס["״']?מ|cm|גרם|g\\b))`, 'i')
const BARE = /^\d+(?:\.\d+)?$/

/**
 * The number of people in a page's recipeYield, or null when it doesn't clearly
 * say one: "24 עוגיות" counts cookies, and "תבנית בקוטר 26" is a size. A bare
 * number is trusted only when nothing beside it says what it counts: many sites
 * send ["24", "24 cookies"].
 */
export function statedServings(recipeYield: unknown): number | null {
  const parts = [recipeYield]
    .flat()
    .map((p) => {
      const o = p as { value?: unknown; unitText?: unknown } | null | undefined
      return (o && typeof o === 'object' ? `${o.value ?? ''} ${o.unitText ?? ''}` : String(o ?? '')).trim()
    })
    .filter(Boolean)
  const usable = (n: unknown) => (Number(n) >= 1 ? Math.round(Number(n)) : null)
  for (const p of parts) {
    const n = usable((p.match(BEFORE) ?? p.match(AFTER))?.[1])
    if (n) return n
  }
  return parts.length && parts.every((p) => BARE.test(p)) ? usable(parts[0]) : null
}

/** For a recipe read from a page: what the page says, else what the model understood, else 4. */
export function pageServings(recipeYield: unknown, model: unknown): number {
  const n = statedServings(recipeYield) ?? Number(model)
  return n >= 1 ? Math.min(20, Math.round(n)) : 4
}
