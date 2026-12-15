import { useEffect, useRef } from 'react'
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react'
import { project, rubberband, settled, stepSpring, velocityOf } from '../engine/spring'
import type { SpringParams } from '../engine/spring'

/**
 * The roulette's slot-machine lever: grab the knob, pull it down, let go.
 *
 * It replaced a "סובב" button because the reels, with a glass band across
 * the middle, read as a picker you were meant to drag. A lever says what to
 * do with your thumb and keeps the reels plainly something you watch.
 *
 * Everything follows the finger 1:1 from where the knob was grabbed (not
 * snapped to its centre), resists softly past either end, and on release
 * the knob keeps the finger's speed: a short, fast flick counts as a full
 * pull because it's projected to where it was going, like a scroll throw.
 * A pull fires at the bottom of the stroke (cause and effect on the same
 * frame), then the lever springs back up with a little bounce; a pull that
 * gives up halfway glides back with none. The knob can be grabbed again at
 * any moment, mid-spring, from wherever it is on screen.
 *
 * The frames are written straight onto the knob and rod (transform only)
 * rather than through React state, so a drag never re-renders the screen.
 * A tap, or Enter/Space, pulls it for you.
 */

const KNOB = 46
const HUB = 30
/** How far down (of the whole stroke) counts as a pull. */
const ARM_AT = 0.55

const RETURN: SpringParams = { damping: 1, response: 0.35 }
const SNAP_BACK: SpringParams = { damping: 0.55, response: 0.5 }
const PULL_THROUGH: SpringParams = { damping: 1, response: 0.16 }

// Until the lever has been pulled once (this app launch), it shows what it's
// for: every NUDGE_EVERY_MS it dips a little and springs back.
let learned = false
const NUDGE_EVERY_MS = 2000

export function Lever({
  height,
  disabled,
  onPull,
  label,
}: {
  height: number
  disabled?: boolean
  onPull: () => void
  label: string
}) {
  const root = useRef<HTMLButtonElement>(null)
  const knob = useRef<HTMLSpanElement>(null)
  const rod = useRef<HTMLSpanElement>(null)
  // From the knob's centre at rest down to the hub's centre.
  const travel = Math.max(40, height - KNOB / 2 - HUB / 2)
  const travelRef = useRef(travel)
  travelRef.current = travel
  const onPullRef = useRef(onPull)
  onPullRef.current = onPull
  const disabledRef = useRef(disabled)
  disabledRef.current = disabled

  const state = useRef({ x: 0, v: 0 })
  const frame = useRef(0)
  const drag = useRef<{
    id: number
    grab: number
    startY: number
    startT: number
    moved: boolean
    armed: boolean
    samples: { t: number; y: number }[]
  } | null>(null)

  const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

  const render = (y: number) => {
    const t = travelRef.current
    const p = Math.max(-0.2, Math.min(1.1, y / t))
    // The knob swells a little as it comes down toward you: the front view
    // of a lever swinging on its hub.
    if (knob.current) knob.current.style.transform = `translateY(${y}px) scale(${1 + 0.12 * p})`
    if (rod.current) rod.current.style.transform = `scaleY(${Math.max(0, (t - y) / t)})`
  }

  const setArmed = (on: boolean) => {
    const el = root.current
    if (!el) return
    if (on) el.dataset.armed = 'true'
    else delete el.dataset.armed
  }

  /** Spring to `target` from wherever the knob is now; `onReach` fires the first time it gets there. */
  const animateTo = (target: number, params: SpringParams, onReach?: () => void) => {
    cancelAnimationFrame(frame.current)
    let last = performance.now()
    let reached = false
    const tick = (now: number) => {
      const dt = (now - last) / 1000
      last = now
      state.current = stepSpring(state.current, target, params, dt)
      const near = Math.abs(state.current.x - target) < 1.5
      if (!reached && near && onReach) {
        reached = true
        state.current = { x: target, v: 0 }
        render(target)
        onReach()
        return
      }
      if (settled(state.current, target)) {
        state.current = { x: target, v: 0 }
        render(target)
        return
      }
      render(state.current.x)
      frame.current = requestAnimationFrame(tick)
    }
    frame.current = requestAnimationFrame(tick)
  }

  const fire = () => {
    learned = true
    // Haptics where the phone allows it (Android; iPhones ignore it).
    navigator.vibrate?.(12)
    onPullRef.current()
  }

  /** Down to the stop, fire, and back up with a bounce. */
  const pullThrough = (params: SpringParams) => {
    setArmed(true)
    if (reduceMotion()) {
      state.current = { x: 0, v: 0 }
      render(0)
      setArmed(false)
      fire()
      return
    }
    animateTo(travelRef.current, params, () => {
      fire()
      setArmed(false)
      animateTo(0, SNAP_BACK)
    })
  }

  useEffect(() => {
    render(state.current.x)
  }, [travel])

  // Shows which way it goes, for as long as nobody has pulled it: a small
  // dip and back, every two seconds. It stops for good at the first real
  // pull, and holds off while the lever is held, moving, or switched off.
  useEffect(() => {
    if (learned || reduceMotion()) return
    const t = window.setInterval(() => {
      if (learned) {
        window.clearInterval(t)
        return
      }
      if (drag.current || disabledRef.current || state.current.x !== 0) return
      animateTo(26, { damping: 1, response: 0.22 }, () => animateTo(0, { damping: 0.5, response: 0.42 }))
    }, NUDGE_EVERY_MS)
    return () => window.clearInterval(t)
  }, [])

  useEffect(() => () => cancelAnimationFrame(frame.current), [])

  const onPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (disabledRef.current || (e.pointerType === 'mouse' && e.button !== 0)) return
    // Grabbed mid-flight: stop where it is on screen and carry on from there.
    cancelAnimationFrame(frame.current)
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // Capture only keeps tracking when the finger strays off the lever.
    }
    drag.current = {
      id: e.pointerId,
      grab: e.clientY - state.current.x,
      startY: e.clientY,
      startT: performance.now(),
      moved: false,
      armed: false,
      samples: [{ t: performance.now(), y: state.current.x }],
    }
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const t = travelRef.current
    const raw = e.clientY - d.grab
    const y = raw < 0 ? rubberband(raw, t) : raw > t ? t + rubberband(raw - t, t) : raw
    if (Math.abs(e.clientY - d.startY) > 6) d.moved = true
    state.current = { x: y, v: 0 }
    render(y)
    const now = performance.now()
    d.samples.push({ t: now, y })
    if (d.samples.length > 8) d.samples.shift()
    const armed = y >= t * ARM_AT
    if (armed !== d.armed) {
      d.armed = armed
      setArmed(armed)
      if (armed) navigator.vibrate?.(6)
    }
  }

  const onPointerUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    drag.current = null
    if (e.type === 'pointercancel') {
      setArmed(false)
      animateTo(0, RETURN)
      return
    }
    // A tap (no real movement) pulls the lever for you.
    if (!d.moved && performance.now() - d.startT < 400) {
      pullThrough({ damping: 1, response: 0.22 })
      return
    }
    const t = travelRef.current
    const v = velocityOf(d.samples)
    state.current = { x: state.current.x, v }
    // Where the throw was headed, not just where the finger stopped.
    const landing = state.current.x + project(v)
    if (landing >= t * ARM_AT && v > -300) {
      pullThrough(PULL_THROUGH)
    } else {
      setArmed(false)
      animateTo(0, RETURN)
    }
  }

  // Keyboard: the button's own click, which pointers never cause here
  // (detail 0 means it didn't come from a press).
  const onClick = (e: ReactMouseEvent<HTMLButtonElement>) => {
    if (e.detail === 0 && !disabledRef.current) pullThrough({ damping: 1, response: 0.22 })
  }

  return (
    <button
      ref={root}
      type="button"
      className="lever"
      style={{ height }}
      aria-label={label}
      disabled={disabled}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onClick={onClick}
    >
      <span className="lever__rail" aria-hidden="true" />
      <span ref={rod} className="lever__rod" style={{ top: KNOB / 2, height: travel }} aria-hidden="true" />
      <span className="lever__hub" style={{ width: HUB, height: HUB }} aria-hidden="true" />
      <span ref={knob} className="lever__knob" style={{ width: KNOB, height: KNOB }} aria-hidden="true" />
    </button>
  )
}
