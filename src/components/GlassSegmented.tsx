import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { pillMove } from '../engine/pillMotion'
import type { PillBox, PillMove } from '../engine/pillMotion'

export type PillPlace = PillBox & PillMove

/**
 * Where the pill goes next and how, from where it is on the screen now, which
 * may be halfway through its last move. `el` is the pill, once there is one.
 */
export function placePill(el: HTMLElement | null, to: PillBox, items: PillBox[]) {
  const style = el && getComputedStyle(el)
  const from = style && { offset: new DOMMatrixReadOnly(style.transform).m41, width: parseFloat(style.width) }
  const move = pillMove(from, to, items)
  // Measured again in the same place, it keeps the move it's making.
  return (last: PillPlace | null): PillPlace =>
    last && last.offset === to.offset && last.width === to.width ? last : { ...to, ...move }
}

export const pillClasses = (p: PillPlace) =>
  `nav__pill${p.flat ? ' nav__pill--flat' : ''}${p.edge ? ` nav__pill--${p.edge}` : ''}`

/**
 * The bottom bar's sliding pill for any row of choices: it glides to the choice
 * with the same bounce, and follows a finger dragged along the bar, choosing
 * only when the finger lifts (see the nav in App.tsx). Spread `bar` on the row,
 * put `pill` first inside it and `itemRef(value)` on each choice; `shown` is the
 * choice to draw as picked, the one under the finger while it's dragged.
 */
export function useSlidingPill<T extends string>(
  value: T | undefined,
  onChange: (value: T) => void,
  pillClass: string,
) {
  const barRef = useRef<HTMLDivElement>(null)
  const itemRefs = useRef(new Map<T, HTMLButtonElement>())
  const pillRef = useRef<HTMLDivElement>(null)
  const [pill, setPill] = useState<PillPlace | null>(null)
  const [settling, setSettling] = useState(false)
  // The choice under the finger mid-drag. In a ref too: a quick drag can end
  // before React has re-rendered with the state.
  const [over, setOver] = useState<T | null>(null)
  const overRef = useRef<T | null>(null)
  const pointer = useRef<number | null>(null)
  const shown = over ?? value

  const measure = useCallback(() => {
    const bar = barRef.current
    const item = shown !== undefined && itemRefs.current.get(shown)
    // offsetLeft, not the on-screen rectangle: the sheet around it may be mid-animation.
    const box = (el: HTMLElement) => ({ offset: el.offsetLeft, width: el.offsetWidth })
    if (bar && item) setPill(placePill(pillRef.current, box(item), [...itemRefs.current.values()].map(box)))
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

  const bar = {
    ref: barRef,
    onPointerDown: (e: ReactPointerEvent) => {
      pointer.current = e.pointerId
      setSettling(false)
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch {
        // Capture is a nice-to-have; its failure shouldn't sink the gesture.
      }
      track(e)
    },
    onPointerMove: (e: ReactPointerEvent) => {
      if (pointer.current === e.pointerId) track(e)
    },
    onPointerUp: (e: ReactPointerEvent) => end(e, true),
    // The browser took the gesture over to scroll the page: nothing was chosen.
    onPointerCancel: (e: ReactPointerEvent) => end(e, false),
  }
  const itemRef = (id: T) => (el: HTMLButtonElement | null) => {
    if (el) itemRefs.current.set(id, el)
    else itemRefs.current.delete(id)
  }
  const pillEl = pill && (
    <div ref={pillRef} className={`${pillClasses(pill)} ${pillClass}`} style={{ width: pill.width, transform: `translateX(${pill.offset}px)` }}>
      <div
        className={`nav__pill-fill${settling ? ' nav__pill-fill--settle' : ''}`}
        onAnimationEnd={() => setSettling(false)}
      />
    </div>
  )
  return { shown, bar, itemRef, pill: pillEl, choose }
}

/** A few choices on one glass bar, with the sliding pill. */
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
  const { shown, bar, itemRef, pill, choose } = useSlidingPill(value, onChange, 'glass-seg__pill')
  return (
    <div {...bar} className={`glass-seg glass${small ? ' glass-seg--small' : ''}`} role="group" aria-label={label}>
      {pill}
      {options.map((o) => (
        <button
          key={o.value}
          ref={itemRef(o.value)}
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
