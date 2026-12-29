import type { DaySlot } from '../types'

/** Days next to each other that eat the same cook, as places in the week (`last` included). */
export interface DayBand {
  first: number
  last: number
}

/**
 * The caramel bands behind the week's row of days: one from a cook to its last
 * day of leftovers, or round the one day of a dish eaten the day it's cooked.
 * Leftovers can skip a day; the band stops there and starts again after it,
 * since running through would say the dish is eaten that day too.
 */
export function dayBands(days: Pick<DaySlot, 'role' | 'cook_session_id'>[]): DayBand[] {
  const bands: DayBand[] = []
  days.forEach((d, i) => {
    if (d.role !== 'cook' && d.role !== 'leftovers') return
    const band = bands[bands.length - 1]
    const joins = band?.last === i - 1 && d.cook_session_id !== null && days[i - 1].cook_session_id === d.cook_session_id
    if (joins) band.last = i
    else bands.push({ first: i, last: i })
  })
  return bands
}
