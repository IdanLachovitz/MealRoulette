import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'

/**
 * A few choices on one glass bar, with the bottom bar's sliding pill: it glides
 * to the choice with the same bounce, and follows a finger dragged along the
 * bar, choosing only when the finger lifts (see the nav in App.tsx).
 */
export function GlassSegmented<T extends string>({
  value,
  options,
  onChange,
  label,
  small,
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
  label: string
  /** A slimmer bar, for one that sits on a photo or in a list's row. */
  small?: boolean
}) {
  const barRef = useRef<HTMLDivElement>(null)
  const itemRefs = useRef(new Map<T, HTMLButtonElement>())
  const [pill, setPill] = useState<{ offset: number; width: number } | null>(null)
  const [settling, setSettling] = useState(false)
  // The choice under the finger mid-drag. In a ref too: a quick drag can end
  // before React has re-rendered with the state.
  const [over, setOver] = useState<T | null>(null)
  const overRef = useRef<T | null>(null)
  const pointer = useRef<number | null>(null)
  const shown = over ?? value

  const measure = useCallback(() => {
    const bar = barRef.current
    const item = itemRefs.current.get(shown)
    // offsetLeft, not the on-screen rectangle: the sheet around it may be mid-animation.
    if (bar && item) setPill({ offset: item.offsetLeft, width: item.offsetWidth })
  }, [shown])

  useLayoutEffect(() => {
    measure()
    // Also when the font arrives or the sheet changes width.
    const watch = new ResizeObserver(measure)
    if (barRef.current) watch.observe(barRef.current)
    itemRefs.current.forEach((el) => watch.observe(el))
    return () => watch.disconnect()
  }, [measure])

  const track = (e: ReactPointerEvent) => {
    let hit: T | null = null
    for (const [id, el] of itemRefs.current) {
      const r = el.getBoundingClientRect()
      if (e.clientX >= r.left && e.clientX <= r.right) hit = id
    }
    overRef.current = hit ?? overRef.current
    setOver(overRef.current)
  }
  const choose = (next: T) => {
    if (next !== value) onChange(next)
  }
  const end = (e: ReactPointerEvent, commit: boolean) => {
    if (pointer.current !== e.pointerId) return
    pointer.current = null
    if (commit && overRef.current) choose(overRef.current)
    overRef.current = null
    setOver(null)
    setSettling(true)
  }

  return (
    <div
      ref={barRef}
      className={`glass-seg glass${small ? ' glass-seg--small' : ''}`}
      role="group"
      aria-label={label}
      onPointerDown={(e) => {
        pointer.current = e.pointerId
        setSettling(false)
        try {
          e.currentTarget.setPointerCapture(e.pointerId)
        } catch {
          // Capture is a nice-to-have; its failure shouldn't sink the gesture.
        }
        track(e)
      }}
      onPointerMove={(e) => pointer.current === e.pointerId && track(e)}
      onPointerUp={(e) => end(e, true)}
      // The browser took the gesture over to scroll the sheet: nothing was chosen.
      onPointerCancel={(e) => end(e, false)}
    >
      {pill && (
        <div className="nav__pill glass-seg__pill" style={{ width: pill.width, transform: `translateX(${pill.offset}px)` }}>
          <div
            className={`nav__pill-fill${settling ? ' nav__pill-fill--settle' : ''}`}
            onAnimationEnd={() => setSettling(false)}
          />
        </div>
      )}
      {options.map((o) => (
        <button
          key={o.value}
          ref={(el) => {
            if (el) itemRefs.current.set(o.value, el)
            else itemRefs.current.delete(o.value)
          }}
          type="button"
          className={`glass-seg__item${shown === o.value ? ' glass-seg__item--on' : ''}`}
          aria-pressed={value === o.value}
          // For the keyboard; a pointer has already chosen by now.
          onClick={() => choose(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}
