import type { DaySlot } from '../types'

/**
 * What the week's row of days draws under each date: a dot for a dish that's
 * eaten the day it's cooked, and one line from the cook to its last day of
 * leftovers. The line is drawn a day at a time, so each day gets its piece:
 * `start`, `middle` or `end`, or `short` for a day of it that touches no other.
 */
export type DayMark = 'dot' | 'start' | 'middle' | 'end' | 'short' | 'empty' | 'none'

/** The marks of a week's days, which come in order of date. */
export function dayMarks(days: Pick<DaySlot, 'role' | 'cook_session_id'>[]): DayMark[] {
  const cookOf = (i: number) => {
    const d = days[i]
    return d && (d.role === 'cook' || d.role === 'leftovers') ? d.cook_session_id : null
  }
  return days.map((d, i) => {
    if (d.role === 'none' || d.role === 'empty') return d.role
    const cook = cookOf(i)
    // Only days next to each other join up. Leftovers can skip a day, and a
    // line through it would say the dish is eaten then too.
    const before = cook !== null && cookOf(i - 1) === cook
    const after = cook !== null && cookOf(i + 1) === cook
    if (before && after) return 'middle'
    if (before) return 'end'
    if (after) return 'start'
    if (d.role === 'leftovers') return 'short'
    return cook !== null && days.some((x) => x.role === 'leftovers' && x.cook_session_id === cook) ? 'short' : 'dot'
  })
}
