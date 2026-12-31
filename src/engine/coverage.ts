import type { DaySlot } from '../types'

/** The longest one cook can cover. The server refuses more (covers_days in schema.sql). */
export const MAX_COVER_DAYS = 4

/**
 * How many days a cook on `date` can feed before its week ends, itself
 * included. Leftovers aren't carried into the next week, so a bigger number
 * would only buy food for days the plan never shows. Days marked "not cooking"
 * are passed over, as they are when the leftovers are laid out.
 */
export function coverLimit(date: string, days: Pick<DaySlot, 'date' | 'role'>[]): number {
  const after = days.filter((d) => d.date > date && d.role !== 'none').length
  return Math.min(MAX_COVER_DAYS, 1 + after)
}
