import { describe, expect, it } from 'vitest'
import { DIE_THROW_MS, dieThrow, restingHeight } from './dieThrow'

describe('dieThrow', () => {
  const frames = dieThrow()

  it('never sinks into the table, and ends lying flat where it should', () => {
    for (const f of frames) expect(f.y).toBeGreaterThanOrEqual(restingHeight(f.spin, f.tumble) - 1e-9)
    expect(frames[frames.length - 1]).toEqual({ ms: DIE_THROW_MS, x: 0, y: 0.5, spin: 0, tumble: 0 })
  })

  it('moves without jumps from one part of the throw to the next', () => {
    // A jump stays as big however finely it's sampled; movement gets smaller.
    const fine = dieThrow(2)
    for (let i = 1; i < fine.length; i++) {
      const [a, b] = [fine[i - 1], fine[i]]
      expect(b.ms).toBeGreaterThan(a.ms)
      expect(Math.abs(b.x - a.x)).toBeLessThan(0.03)
      expect(Math.abs(b.y - a.y)).toBeLessThan(0.03)
      expect(Math.abs(b.spin - a.spin)).toBeLessThan(1.5)
      expect(Math.abs(b.tumble - a.tumble)).toBeLessThan(1.5)
    }
  })

  it('is over before the roulette stops (3 seconds)', () => {
    expect(DIE_THROW_MS).toBeLessThan(2850)
  })
})
