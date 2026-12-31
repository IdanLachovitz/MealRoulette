import type { DaySlot } from '../types'

/** The longest one cook can cover. The server refuses more (covers_days in schema.sql). */
export const MAX_COVER_DAYS = 4

/**
 * How many days a cook on `date` can feed before the next cook or the end of
 * its week, itself included. Leftovers stop at both (relayoutDays), so a bigger
 * number would only buy food for days the plan never gives it. Days marked "not
 * cooking" are passed over, as they are when the leftovers are laid out.
 */
export function coverLimit(date: string, days: Pick<DaySlot, 'date' | 'role'>[]): number {
  const after = days.filter((d) => d.date > date).sort((a, b) => a.date.localeCompare(b.date))
  const nextCook = after.findIndex((d) => d.role === 'cook')
  const free = (nextCook < 0 ? after : after.slice(0, nextCook)).filter((d) => d.role !== 'none')
  return Math.min(MAX_COVER_DAYS, 1 + free.length)
}
