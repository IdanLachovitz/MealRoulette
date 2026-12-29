import { describe, expect, it } from 'vitest'
import type { DayRole } from '../types'
import { dayBands } from './dayBands'

/** The bands as "first-last". */
const week = (...days: [DayRole, string?][]) =>
  dayBands(days.map(([role, id]) => ({ role, cook_session_id: id ?? null }))).map((b) => `${b.first}-${b.last}`)

describe('dayBands', () => {
  it('gives a cook with no leftovers a band of its own, also right beside another cook', () => {
    expect(week(['cook', 'a'], ['cook', 'b'])).toEqual(['0-0', '1-1'])
  })

  it('runs one band from the cook to its last day of leftovers', () => {
    expect(week(['cook', 'a'], ['leftovers', 'a'], ['leftovers', 'a'], ['cook', 'b'], ['leftovers', 'b'])).toEqual([
      '0-2', '3-4',
    ])
  })

  it("breaks the band where a day in between isn't the dish's", () => {
    expect(week(['cook', 'a'], ['none'], ['leftovers', 'a'])).toEqual(['0-0', '2-2'])
    expect(week(['cook', 'a'], ['leftovers', 'a'], ['cook', 'b'], ['leftovers', 'a'])).toEqual(['0-1', '2-2', '3-3'])
  })

  it('leaves out days without a dish, and never joins days with no cook set', () => {
    expect(week(['empty'], ['none'], ['cook'], ['cook'])).toEqual(['2-2', '3-3'])
  })
})
