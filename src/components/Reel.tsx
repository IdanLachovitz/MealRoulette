import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'

/**
 * The roulette's slot reel: a column of dishes that rolls and stops with the
 * winner in the middle row, under a glass band.
 *
 * Like the wheel it replaced, the reel only shows a decision that was already
 * made: the screen draws the winner (engine/roulette.ts) and hands it over,
 * and the reel works out how far to roll so that dish lands in the middle.
 *
 * The rows are the items repeated end to end. `pos` is the index of the row
 * in the middle, counted along that endless list. Only the rows between
 * where a roll starts and where it ends are rendered, each placed absolutely.
 *
 * Every roll is the same short distance (TRAVEL rows), however big the
 * library: the item in row i is items[(i + offset) % n], and a roll picks a
 * new offset for the rows past its first few so that the winner is exactly
 * TRAVEL rows down. Rolling until the winner came round in the plain order
 * meant up to three loops plus most of a fourth, which for 76 dishes was
 * some 300 rows, each with a photo, created the moment spin was pressed;
 * that's what made the start of a spin stutter. Nobody can read the order
 * of rows going past at that speed, so nothing is lost.
 */
export interface ReelItem {
  id: string
  name: string
  /** A photo for the row. Rows without one (combo parts) show the name only. */
  img?: string | null
}

/** Rows on show: the one under the band, and AROUND on each side of it. */
export const REEL_ROWS = 5
const AROUND = (REEL_ROWS - 1) / 2
/** Rows rolled past on every spin. */
const TRAVEL = 28
/** Rows after the start that keep the old order, so nothing on screen changes as a roll begins. */
const KEEP = AROUND + 2

export function Reel({
  items,
  winnerId,
  spinKey,
  durationMs,
  rowHeight = 96,
  compact = false,
  ariaLabel,
}: {
  items: ReelItem[]
  winnerId: string | null
  /** Goes up by one for every spin; a change is what starts a roll. */
  spinKey: number
  durationMs: number
  rowHeight?: number
  /** Narrow, text-only rows, for the three side-by-side combo reels. */
  compact?: boolean
  ariaLabel: string
}) {
  const n = items.length
  const [pos, setPos] = useState(0)
  const [from, setFrom] = useState(0)
  const [animating, setAnimating] = useState(false)
  // Row i shows items[(i + offset) % n], or (i + next) from row `split` on.
  const [order, setOrder] = useState({ offset: 0, next: 0, split: Infinity })
  const posRef = useRef(0)
  posRef.current = pos
  const lastKey = useRef(spinKey)

  const reduceMotion =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

  // Before the first spin, show the winner if there is one (coming back to
  // the screen), otherwise the first item. Always one whole loop in, so the
  // rows above the middle have dishes in them too.
  useLayoutEffect(() => {
    if (n === 0) return
    const i = winnerId ? Math.max(0, items.findIndex((it) => it.id === winnerId)) : 0
    setPos(n + i)
    setFrom(n + i)
    setOrder({ offset: 0, next: 0, split: Infinity })
    // Only on the way in and when the list itself changes length.
  }, [n])

  useEffect(() => {
    if (spinKey === lastKey.current) return
    lastKey.current = spinKey
    if (n === 0 || !winnerId) return
    const winner = items.findIndex((it) => it.id === winnerId)
    if (winner < 0) return

    // Restart from the same item near the top of the list, so the numbers
    // never grow without end. Nothing on screen changes: row (pos % n) shows
    // the same dish wherever it sits.
    const start = (posRef.current % n) + n
    const target = start + TRAVEL
    const offset = order.split === Infinity ? order.offset : order.next
    const next = (((winner - target) % n) + n) % n

    if (reduceMotion) {
      setAnimating(false)
      setOrder({ offset: next, next, split: Infinity })
      setFrom(target)
      setPos(target)
      return
    }
    setOrder({ offset, next, split: start + KEEP })
    // Two steps: first jump (unanimated) to the restart row, then, a frame
    // later, roll from there. In one render the browser would see only the
    // final transform and slide there from wherever the reel last stopped.
    setAnimating(false)
    setFrom(start)
    setPos(start)
    const raf = requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        setAnimating(true)
        setPos(target)
      }),
    )
    return () => cancelAnimationFrame(raf)
  }, [spinKey])

  // The rows that can be seen during this roll, from above the start to below
  // the end, and one more each way.
  const lo = Math.max(0, Math.min(from, pos) - AROUND - 1)
  const hi = Math.max(from, pos) + AROUND + 1
  const rows: number[] = []
  if (n > 0) for (let i = lo; i <= hi; i++) rows.push(i)

  return (
    <div
      className={`reel${compact ? ' reel--compact' : ''}`}
      style={{ height: rowHeight * REEL_ROWS, '--row': `${rowHeight}px` } as CSSProperties}
      role="img"
      aria-label={ariaLabel}
    >
      <div className="reel__band glass" style={{ top: rowHeight * AROUND, height: rowHeight }} />
      <div className="reel__window">
        <div
          className="reel__track"
          style={{
            transform: `translateY(${-(pos - AROUND) * rowHeight}px)`,
            transition: animating ? `transform ${durationMs}ms cubic-bezier(0.12, 0.75, 0.12, 1)` : 'none',
          }}
          onTransitionEnd={() => {
            // Settle: the rows around the winner already use the new order,
            // so the whole reel can switch to it, and only they stay mounted.
            setAnimating(false)
            setFrom(pos)
            setOrder((o) => ({ offset: o.split === Infinity ? o.offset : o.next, next: 0, split: Infinity }))
          }}
        >
          {rows.map((i) => {
            const shift = i >= order.split ? order.next : order.offset
            const item = items[(i + shift) % n]
            return (
              <div key={i} className="reel__row" style={{ top: i * rowHeight, height: rowHeight }}>
                {!compact && item.img && <img className="reel__img" src={item.img} alt="" decoding="async" />}
                <span className="reel__name">{item.name}</span>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
