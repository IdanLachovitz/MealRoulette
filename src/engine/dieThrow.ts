/**
 * The throw of the die under the roulette, worked out the way a real one moves:
 * it comes in from the right in the air, hits the table a few times, each hop
 * lower and shorter than the last, then rolls on over its own edges, nearly
 * stops balanced on the last one, drops flat and gives one small rock.
 *
 * Lengths are in sides of the die. `x` is how far it still is from where it
 * stops, `y` its middle's height over the table. `spin` turns it the way it
 * travels, `tumble` end over end (only in the air); both end at 0.
 */
export interface DieFrame {
  ms: number
  x: number
  y: number
  spin: number
  tumble: number
}

const RAD = Math.PI / 180

/** How high the middle is when the lowest corner just touches the table. */
export function restingHeight(spin: number, tumble: number): number {
  const s = Math.abs(Math.sin(spin * RAD))
  const c = Math.abs(Math.cos(spin * RAD))
  return (s + c * (Math.abs(Math.cos(tumble * RAD)) + Math.abs(Math.sin(tumble * RAD)))) / 2
}

/** Distance, height and turns of each hop. The first starts at its top, as if just let go. */
const HOPS = [
  { ms: 380, dx: 1.6, up: 0.9, spin: 200, tumble: 150 },
  { ms: 360, dx: 1.1, up: 0.55, spin: 150, tumble: 80 },
  { ms: 240, dx: 0.7, up: 0.2, spin: 100, tumble: 40 },
]
/** Quarter turns over an edge. `hang` is how much it slows while balanced on it. */
const ROLLS = [
  { ms: 380, hang: 0.35 },
  { ms: 660, hang: 0.8 },
]
const ROCK = { ms: 240, deg: 7 }

export const DIE_THROW_MS = [...HOPS, ...ROLLS, ROCK].reduce((sum, part) => sum + part.ms, 0)

/** Where the middle is after turning `deg` over the edge ahead, from lying flat. */
const overEdge = (deg: number) => 0.5 - Math.SQRT1_2 * Math.cos((45 + deg) * RAD)

export function dieThrow(stepMs = 20): DieFrame[] {
  const frames: DieFrame[] = []
  let ms = 0
  let x = HOPS.reduce((sum, h) => sum + h.dx, 0) + ROLLS.length
  let spin = HOPS.reduce((sum, h) => sum + h.spin, 0) + 90 * ROLLS.length
  let tumble = HOPS.reduce((sum, h) => sum + h.tumble, 0)

  /** Frames for one part of the throw, `p` running from 0 up to (not including) 1. */
  const part = (length: number, at: (p: number) => Omit<DieFrame, 'ms'>) => {
    const steps = Math.max(1, Math.round(length / stepMs))
    for (let i = 0; i < steps; i++) frames.push({ ms: ms + (length * i) / steps, ...at(i / steps) })
    ms += length
  }

  HOPS.forEach((hop, i) => {
    part(hop.ms, (p) => {
      const s = spin - hop.spin * p
      const t = tumble - hop.tumble * p
      const lift = i === 0 ? 1 - p * p : 4 * p * (1 - p)
      return { x: x - hop.dx * p, y: restingHeight(s, t) + hop.up * lift, spin: s, tumble: t }
    })
    x -= hop.dx
    spin -= hop.spin
    tumble -= hop.tumble
  })

  for (const roll of ROLLS) {
    part(roll.ms, (p) => {
      const deg = 90 * (p + (roll.hang * Math.sin(2 * Math.PI * p)) / (2 * Math.PI))
      return { x: x - overEdge(deg), y: restingHeight(deg, 0), spin: spin - deg, tumble: 0 }
    })
    x -= 1
    spin -= 90
  }

  part(ROCK.ms, (p) => {
    const deg = ROCK.deg * Math.sin(Math.PI * p)
    return { x: -overEdge(deg), y: restingHeight(deg, 0), spin: -deg, tumble: 0 }
  })
  frames.push({ ms, x: 0, y: 0.5, spin: 0, tumble: 0 })
  return frames
}
