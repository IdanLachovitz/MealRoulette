import { useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { SWEEP_STARTS, sweepTo, sweptAway } from '../engine/swipeAway'
import { Icon } from './Icon'

/**
 * The message at the bottom of the screen. It goes by itself after a few
 * seconds (state.tsx); its ✕, or sweeping it aside or down with a finger or the
 * mouse, sends it off sooner.
 */
export function Toast({
  text,
  actionLabel,
  onAction,
  onClose,
}: {
  text: string
  actionLabel?: string
  onAction: () => void
  onClose: () => void
}) {
  const start = useRef<{ x: number; y: number; at: number } | null>(null)
  const swept = useRef(false)
  const [at, setAt] = useState({ x: 0, y: 0 })
  const [held, setHeld] = useState(false)
  const [leaving, setLeaving] = useState(false)

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (leaving || (e.pointerType === 'mouse' && e.button !== 0)) return
    start.current = { x: e.clientX, y: e.clientY, at: performance.now() }
    swept.current = false
  }
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const from = start.current
    if (!from) return
    const dx = e.clientX - from.x
    const dy = e.clientY - from.y
    if (!swept.current) {
      if (Math.hypot(dx, dy) < SWEEP_STARTS) return
      // Only once it's a sweep: captured from the start, a plain press of
      // "בטל" would land on the message instead of the button.
      swept.current = true
      setHeld(true)
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch {
        // It only keeps following a pointer that leaves the message.
      }
    }
    setAt(sweepTo(dx, dy))
  }
  const letGo = (e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const from = start.current
    start.current = null
    setHeld(false)
    if (!from || !swept.current) return
    const dx = e.clientX - from.x
    const dy = e.clientY - from.y
    if (cancelled || !sweptAway(dx, dy, performance.now() - from.at)) return setAt({ x: 0, y: 0 })
    const { x, y } = sweepTo(dx, dy)
    setLeaving(true)
    setAt(y ? { x: 0, y: window.innerHeight / 3 } : { x: Math.sign(x) * window.innerWidth, y: 0 })
    // Not on transitionend, which reduced motion never sends.
    window.setTimeout(onClose, 200)
  }

  return (
    <div
      className="toast"
      role="status"
      aria-live="polite"
      style={{
        translate: `${at.x}px ${at.y}px`,
        opacity: leaving ? 0 : 1 - Math.min(0.5, (Math.abs(at.x) + at.y) / 300),
        transition: held ? 'none' : 'translate 0.2s ease-out, opacity 0.2s ease-out',
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => letGo(e, false)}
      onPointerCancel={(e) => letGo(e, true)}
      // A sweep that began on a button isn't a press of it.
      onClickCapture={(e) => {
        if (!swept.current) return
        swept.current = false
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      <span style={{ flex: 1 }}>{text}</span>
      {actionLabel && (
        <button type="button" className="toast__action" onClick={onAction}>
          {actionLabel}
        </button>
      )}
      <button type="button" className="toast__close" aria-label="סגירת ההודעה" onClick={onClose}>
        <Icon name="close" size={20} />
      </button>
    </div>
  )
}
