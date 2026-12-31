import { describe, expect, it } from 'vitest'
import { sweepTo, sweptAway } from './swipeAway'

describe('sweeping a message away', () => {
  it('follows the finger to either side or down, never up', () => {
    expect(sweepTo(40, 8)).toEqual({ x: 40, y: 0 })
    expect(sweepTo(-40, -8)).toEqual({ x: -40, y: 0 })
    expect(sweepTo(5, 30)).toEqual({ x: 0, y: 30 })
    expect(sweepTo(5, -30)).toEqual({ x: 0, y: 0 })
  })

  it('leaves when taken far enough, or flicked', () => {
    expect(sweptAway(90, 0, 900)).toBe(true)
    expect(sweptAway(-90, 10, 900)).toBe(true)
    expect(sweptAway(0, 90, 900)).toBe(true)
    expect(sweptAway(30, 0, 40)).toBe(true)
  })

  it('comes back from a short pull, a shaky tap, or a pull upwards', () => {
    expect(sweptAway(40, 0, 600)).toBe(false)
    expect(sweptAway(5, 3, 2)).toBe(false)
    expect(sweptAway(0, -200, 100)).toBe(false)
  })
})
