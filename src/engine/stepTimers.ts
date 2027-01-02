/**
 * Timers for cooking mode, read out of a recipe step's own text: "אופים 25
 * דקות" gets a 25-minute timer button, without the recipe having to store
 * timers separately. Recipes are AI-written Hebrew, so this covers the ways
 * it actually writes a duration: a number of minutes or hours, a range
 * ("15-20 דקות", timed at the upper end so nothing comes out underdone),
 * and the word forms (דקה, חצי שעה, שעה ורבע, שעתיים וחצי, שלוש שעות).
 */

const HOUR_WORDS: Record<string, number> = { שלוש: 3, ארבע: 4, חמש: 5, שש: 6 }
const HOURS = Object.keys(HOUR_WORDS).join('|')
/** What can follow the hours: "וחצי", "ורבע", "ושלושת רבעי", "ו־20 דקות". */
const PART = String.raw`(?:\s+ו(?:(חצי|רבע|שלושת רבעי)|[-־]?\s?(\d+)\s*(?:דקות|דק['׳]?)))`
const partMinutes = (word?: string, digits?: string) =>
  digits ? Number(digits) : word === 'חצי' ? 30 : word === 'רבע' ? 15 : word ? 45 : 0

/** "דקה פחות מהכתוב על האריזה" says how much to take off, not how long to wait.
 *  "10 דקות פחות או יותר" is about ten minutes, and "לפחות" is another word. */
const TAKEN_OFF = /^(?:\s*(?:או|[-–])\s*שתיים)?\s+פחות(?![א-ת])(?!\s+או\s+יותר)/

/** Minutes for each duration the step mentions, in order, without repeats. */
export function stepTimers(step: string): number[] {
  const found: { at: number; minutes: number }[] = []
  const add = (at: number, length: number, minutes: number) => {
    if (TAKEN_OFF.test(step.slice(at + length))) return
    if (minutes > 0 && minutes <= 24 * 60) found.push({ at, minutes: Math.round(minutes) })
  }
  // The longer forms first, each blanked out once read, so "שעתיים וחצי" isn't
  // also read as "שעתיים", nor "חצי שעה" as "שעה".
  let text = step
  const forms: [RegExp, (m: string[]) => number][] = [
    [/שעתיים\s*(?:עד|[-–])\s*שלוש(?: שעות)?/g, () => 180],
    [new RegExp(`(\\d+) שעות${PART}`, 'g'), (m) => Number(m[1]) * 60 + partMinutes(m[2], m[3])],
    [new RegExp(`(?<!ו)(${HOURS}) שעות${PART}?`, 'g'), (m) => HOUR_WORDS[m[1]] * 60 + partMinutes(m[2], m[3])],
    [new RegExp(`שעתיים${PART}?`, 'g'), (m) => 120 + partMinutes(m[1], m[2])],
    [new RegExp(`שעה${PART}`, 'g'), (m) => 60 + partMinutes(m[1], m[2])],
    [/חצי שעה/g, () => 30],
    [/רבע שעה/g, () => 15],
    [/שלושת רבעי שעה/g, () => 45],
    [/(?<![\d.])\s?שעה/g, () => 60],
    [/(?<![\d.])\s?דקה(?!\s*ו)/g, () => 1],
  ]
  for (const [pattern, minutes] of forms) {
    for (const m of [...text.matchAll(pattern)]) {
      add(m.index, m[0].length, minutes(m))
      text = text.slice(0, m.index) + ' '.repeat(m[0].length) + text.slice(m.index + m[0].length)
    }
  }

  const numeric = /(\d+(?:\.\d+)?)(?:\s*[-–עד]+\s*(\d+(?:\.\d+)?))?\s*(דקות|דקה|דק['׳]?|שעות|שעה)/g
  for (const m of text.matchAll(numeric)) {
    const value = Number(m[2] ?? m[1])
    const perUnit = m[3].startsWith('ש') ? 60 : 1
    add(m.index ?? 0, m[0].length, value * perUnit)
  }

  return [...new Set(found.sort((a, b) => a.at - b.at).map((f) => f.minutes))]
}

/** "1:05:00" / "4:30" for a countdown of `seconds`. */
export function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}
