import { describe, expect, it } from 'vitest'
// @ts-expect-error The app has no Node types, and vitest gives any .css import as empty.
import { readFileSync } from 'node:fs'
import { LIQUID_OVERSHOOT, pillMove } from './pillMotion'

/** The day strip on a phone: seven days of 50px, 2px apart, inside 4px of padding. */
const days = Array.from({ length: 7 }, (_, i) => ({ offset: 4 + i * 52, width: 50 }))
const move = (from: number, to: number) => pillMove(days[from], days[to], days)

describe('pillMove', () => {
  it('never bounces on the way to the first or last day', () => {
    for (let from = 1; from < 7; from++) expect(move(from, 0)).toEqual({ flat: true, edge: 'left' })
    for (let from = 0; from < 6; from++) expect(move(from, 6)).toEqual({ flat: true, edge: 'right' })
  })

  it('bounces between the days in the middle, and when leaving an end', () => {
    for (let from = 0; from < 7; from++)
      for (let to = 1; to < 6; to++) expect(move(from, to)).toEqual({ flat: false, edge: null })
  })

  it('stops without a bounce next to a narrow last choice, where a long way would carry it out', () => {
    const items = [
      { offset: 5, width: 40 },
      { offset: 49, width: 100 },
      { offset: 153, width: 200 },
      { offset: 357, width: 12 },
    ]
    expect(pillMove(items[0], items[2], items).flat).toBe(true)
    expect(pillMove(items[1], items[2], items).flat).toBe(true)
    expect(pillMove(items[0], items[1], items).flat).toBe(false)
  })

  it('has nothing to bounce from when it first appears', () => {
    expect(pillMove(null, days[0], days)).toEqual({ flat: false, edge: 'left' })
  })

  it('knows how far the curve in the stylesheet really goes', () => {
    const css: string = readFileSync('src/styles/theme.css', 'utf8')
    const [, y1, , y2] = css.match(/--ease-liquid: cubic-bezier\(([^)]+)\)/)![1].split(',').map(Number)
    let peak = 0
    for (let t = 0; t <= 1; t += 0.001) {
      peak = Math.max(peak, 3 * (1 - t) ** 2 * t * y1 + 3 * (1 - t) * t ** 2 * y2 + t ** 3)
    }
    expect(peak - 1).toBeLessThanOrEqual(LIQUID_OVERSHOOT)
    expect(peak - 1).toBeGreaterThan(LIQUID_OVERSHOOT - 0.01)
  })
})
