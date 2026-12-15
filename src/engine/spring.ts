/**
 * The physics behind everything you can grab: the roulette's lever, a sheet
 * pulled down to close. Pure numbers, no DOM, so it's unit-tested like the
 * rest of the engine.
 *
 * A spring is described the way Apple's designers describe one, by two
 * numbers instead of mass/stiffness/damping:
 *  - damping: 1 settles without overshooting; below 1 it bounces, the lower
 *    the bouncier. Bounce is for things the user threw (a released lever),
 *    never for something that just appeared.
 *  - response: roughly how many seconds it takes to get there. Not a
 *    duration: the settle time comes out of the physics.
 * A spring starts from wherever the thing is on screen and with whatever
 * speed it already has, which is what lets a gesture hand over to an
 * animation without a seam, and an animation be grabbed again mid-flight.
 */
export interface SpringParams {
  damping: number
  response: number
}

export interface SpringState {
  /** Position, in px. */
  x: number
  /** Velocity, in px per second. */
  v: number
}

/** One frame of `dt` seconds toward `target`. */
export function stepSpring(state: SpringState, target: number, params: SpringParams, dt: number): SpringState {
  // Unit mass: stiffness from the response's period, damping from its ratio.
  const k = Math.pow((2 * Math.PI) / params.response, 2)
  const c = (4 * Math.PI * params.damping) / params.response
  let { x, v } = state
  // Small fixed steps keep a stiff spring stable even when a frame runs
  // long (a busy phone, a backgrounded tab coming back).
  const steps = Math.max(1, Math.ceil(Math.min(dt, 0.1) / (1 / 240)))
  const h = Math.min(dt, 0.1) / steps
  for (let i = 0; i < steps; i++) {
    const a = -k * (x - target) - c * v
    v += a * h
    x += v * h
  }
  return { x, v }
}

/** Close enough to the target, and slow enough, to stop animating. */
export function settled(state: SpringState, target: number): boolean {
  return Math.abs(state.x - target) < 0.5 && Math.abs(state.v) < 8
}

/**
 * Where a flick would come to rest, measured from where it was let go: the
 * same exponential deceleration as scrolling. 0.998 feels like a scroll
 * view; 0.99 stops sooner.
 */
export function project(velocity: number, decelerationRate = 0.99): number {
  return ((velocity / 1000) * decelerationRate) / (1 - decelerationRate)
}

/**
 * How far something follows the finger once it's `overshoot` px past an
 * edge: less and less the further it goes, so the edge feels soft instead of
 * like a wall. `dimension` is the size of the thing being dragged.
 */
export function rubberband(overshoot: number, dimension: number, constant = 0.55): number {
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot))
}

/** Pointer velocity, in px/s, from the last ~100ms of samples. */
export function velocityOf(samples: { t: number; y: number }[]): number {
  if (samples.length < 2) return 0
  const last = samples[samples.length - 1]
  let first = samples[0]
  for (const s of samples) {
    if (last.t - s.t <= 100) {
      first = s
      break
    }
  }
  const dt = last.t - first.t
  return dt > 0 ? ((last.y - first.y) / dt) * 1000 : 0
}
