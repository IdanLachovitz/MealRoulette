/**
 * Sweeping a message off the screen (components/Toast.tsx): to either side, or
 * down past the edge it came from. Upwards there's nowhere for it to go.
 */
/** Less than this is a tap that shook, not a sweep. */
export const SWEEP_STARTS = 6
/** Let go past this, it leaves; before it, it comes back. */
const FAR = 70
/** A quick flick leaves too, however short: pixels per millisecond. */
const FAST = 0.5

/** Where the message is while it's held: along one line, the one the finger mostly took. */
export function sweepTo(dx: number, dy: number): { x: number; y: number } {
  if (Math.abs(dx) >= dy) return Math.abs(dx) >= Math.abs(dy) ? { x: dx, y: 0 } : { x: 0, y: 0 }
  return { x: 0, y: Math.max(0, dy) }
}

/** Whether it leaves when let go there, after so many milliseconds. */
export function sweptAway(dx: number, dy: number, ms: number): boolean {
  const { x, y } = sweepTo(dx, dy)
  const way = Math.abs(x) + y
  return way >= FAR || (way >= SWEEP_STARTS * 3 && way / Math.max(1, ms) >= FAST)
}
