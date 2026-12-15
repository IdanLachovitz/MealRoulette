import { describe, expect, it } from 'vitest'
import { project, rubberband, settled, stepSpring } from './spring'

/** Runs a spring at 60fps until it settles, or gives up after `maxMs`. */
function run(from: number, to: number, velocity: number, damping: number, response: number, maxMs = 5000) {
  let s = { x: from, v: velocity }
  let peak = from
  let ms = 0
  while (!settled(s, to) && ms < maxMs) {
    s = stepSpring(s, to, { damping, response }, 1 / 60)
    peak = to > from ? Math.max(peak, s.x) : Math.min(peak, s.x)
    ms += 1000 / 60
  }
  return { s, peak, ms }
}

describe('stepSpring', () => {
  it('reaches its target and stops', () => {
    const { s, ms } = run(0, 100, 0, 1, 0.4)
    expect(s.x).toBeCloseTo(100, 0)
    expect(ms).toBeLessThan(2000)
  })

  it('never overshoots when critically damped', () => {
    expect(run(0, 100, 0, 1, 0.4).peak).toBeLessThanOrEqual(100.5)
  })

  it('overshoots when under-damped', () => {
    expect(run(0, 100, 0, 0.5, 0.4).peak).toBeGreaterThan(110)
  })

  it('settles sooner with a shorter response', () => {
    expect(run(0, 100, 0, 1, 0.2).ms).toBeLessThan(run(0, 100, 0, 1, 0.6).ms)
  })

  it('carries the velocity it starts with', () => {
    // Thrown away from the target, it first keeps going that way.
    const s = stepSpring({ x: 50, v: 2000 }, 0, { damping: 1, response: 0.4 }, 1 / 60)
    expect(s.x).toBeGreaterThan(50)
  })

  it('stays stable over a long frame', () => {
    const s = stepSpring({ x: 0, v: 0 }, 100, { damping: 1, response: 0.1 }, 0.25)
    expect(Number.isFinite(s.x)).toBe(true)
    expect(s.x).toBeLessThanOrEqual(101)
  })
})

describe('project', () => {
  it('throws further the faster the flick', () => {
    expect(project(2000)).toBeGreaterThan(project(500))
    expect(project(0)).toBe(0)
    expect(project(-1000)).toBeLessThan(0)
  })
})

describe('rubberband', () => {
  it('follows less the further past the edge', () => {
    const a = rubberband(50, 300)
    const b = rubberband(200, 300)
    expect(a).toBeLessThan(50)
    expect(b - a).toBeLessThan(150)
    expect(rubberband(-50, 300)).toBe(-a)
  })
})
