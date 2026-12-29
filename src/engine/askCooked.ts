/**
 * Which cooks to ask about once their day has passed: "was it made?". The
 * answer is what keeps a dish from being offered again too soon, and the check
 * that gives it isn't on days that have passed.
 *
 * Pure, so the rule is unit-tested without the week screen.
 */
import { addDays } from './dates'
import type { CookSession } from '../types'

/** Further back than this nobody remembers, and it hardly matters any more. */
export const ASK_DAYS_BACK = 7

/**
 * What a "no" is remembered by. With the date, so a dish that wasn't made and
 * was moved to a later day is asked about again after that one.
 */
export const askKey = (s: CookSession) => `${s.id}:${s.cook_date}`

export function cooksToAskAbout(sessions: CookSession[], saidNo: string[], today: string): CookSession[] {
  const from = addDays(today, -ASK_DAYS_BACK)
  return sessions
    .filter(
      (s) =>
        !s.deleted_at &&
        !s.is_cooked &&
        s.cook_date < today &&
        s.cook_date >= from &&
        !saidNo.includes(askKey(s)),
    )
    .sort((a, b) => b.cook_date.localeCompare(a.cook_date))
}
