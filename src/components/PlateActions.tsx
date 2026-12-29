import { useEffect, useRef, useState } from 'react'
import { plateSpots, spotCentre, spotOutline } from '../engine/plateLayout'
import { COMPONENT_LABEL } from '../types'
import type { ComponentType } from '../types'
import { Icon } from './Icon'

/**
 * What can be done with each food, on the plate itself: tapping a food opens
 * three round buttons around it (swap it, take it off, never suggest it).
 * Lies over the food's picture, invisible until then. The tap areas are the
 * same sections the picture was put together from (engine/plateLayout.ts).
 */
export function PlateActions({
  foods,
  onSwap,
  onRemove,
  onExclude,
}: {
  foods: { type: ComponentType; name: string }[]
  onSwap: (t: ComponentType) => void
  onRemove: (t: ComponentType) => void
  onExclude: (t: ComponentType) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState<ComponentType | null>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(null)
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const spots = plateSpots(foods.map((f) => f.type))
  const nameOf = (t: ComponentType) => foods.find((f) => f.type === t)?.name ?? ''
  const spot = spots.find((s) => s.type === open)
  const act = (run: (t: ComponentType) => void) => () => {
    if (!open) return
    setOpen(null)
    run(open)
  }

  return (
    <div ref={ref} className="plate-actions">
      {spots.map((s) => (
        <button
          key={s.type}
          type="button"
          className="plate-actions__food"
          style={{ clipPath: `polygon(${spotOutline(s).map((p) => `${p.x}% ${p.y}%`).join(', ')})` }}
          aria-expanded={open === s.type}
          aria-label={`${nameOf(s.type)}: החלפה, הורדה או לא להציע שוב`}
          onClick={() => setOpen(open === s.type ? null : s.type)}
        />
      ))}
      {spot && (
        <div
          key={spot.type}
          // "לעולם לא" goes to the plate's outer side, never over the next food,
          // where someone reaching for that one would press it.
          className={`plate-actions__ring${spotCentre(spot).x > 0.01 ? ' plate-actions__ring--right' : ''}`}
          role="group"
          aria-label={nameOf(spot.type)}
          style={{ left: `${(0.5 + spotCentre(spot).x) * 100}%`, top: `${(0.5 + spotCentre(spot).y) * 100}%` }}
        >
          <button type="button" aria-label={`החלף את ${nameOf(spot.type)}`} onClick={act(onSwap)}>
            <Icon name="refresh" size={20} />
            החלף
          </button>
          {/* The last food can't be taken off: there'd be no meal. */}
          <button
            type="button"
            aria-label={`הורד את ${nameOf(spot.type)}, בלי ${COMPONENT_LABEL[spot.type]}`}
            disabled={foods.length === 1}
            onClick={act(onRemove)}
          >
            <Icon name="close" size={20} />
            בלי
          </button>
          <button
            type="button"
            className="plate-actions__never"
            aria-label={`לא להציע שוב את ${nameOf(spot.type)}`}
            onClick={act(onExclude)}
          >
            <Icon name="ban" size={20} />
            לעולם לא
          </button>
        </div>
      )}
    </div>
  )
}
