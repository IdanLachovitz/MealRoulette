import { describe, expect, it } from 'vitest'
import type { DayRole } from '../types'
import { dayMarks } from './dayMarks'

const week = (...days: [DayRole, string?][]) =>
  dayMarks(days.map(([role, id]) => ({ role, cook_session_id: id ?? null })))

describe('dayMarks', () => {
  it('draws a dot for a cook with no leftovers, also right beside another cook', () => {
    expect(week(['cook', 'a'], ['cook', 'b'])).toEqual(['dot', 'dot'])
  })

  it('draws one line from the cook to its last day of leftovers', () => {
    expect(week(['cook', 'a'], ['leftovers', 'a'], ['leftovers', 'a'], ['cook', 'b'], ['leftovers', 'b'])).toEqual([
      'start', 'middle', 'end', 'start', 'end',
    ])
  })

  it("breaks the line where a day in between isn't the dish's", () => {
    expect(week(['cook', 'a'], ['none'], ['leftovers', 'a'])).toEqual(['short', 'none', 'short'])
    expect(week(['cook', 'a'], ['leftovers', 'a'], ['cook', 'b'], ['leftovers', 'a'])).toEqual([
      'start', 'end', 'dot', 'short',
    ])
  })

  it('leaves days without a dish as they are, and never joins days with no cook set', () => {
    expect(week(['empty'], ['none'], ['cook'], ['cook'])).toEqual(['empty', 'none', 'dot', 'dot'])
  })
})
