import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { Icon } from './Icon'
import { FoodPile } from './FoodPile'
import { mealKey } from '../engine/food-look'
import type { ReelItem } from './Reel'
import type { ComponentType } from '../types'

/**
 * The roulette's other face: instead of a slot machine, a plate on the table,
 * seen at an angle. Drawing spins it like a lazy Susan while what's on it
 * flickers through the candidates, slower and slower; when it stops, the
 * plate tips up toward you with what came out on it.
 *
 * Like the reel, it only shows a decision that was already made: the screen
 * draws the winner and hands it over (engine/roulette.ts).
 *
 * A full meal is the dish's photo, filling the plate's well, flickering
 * through the candidates while it turns. A built meal has no photo
 * (components are names only), so it's plated: a helping of each part,
 * drawn as food (FoodPile.tsx), arranged the way it would be served. The
 * plate keeps what was on it while it turns, fast and then slower, and the
 * new helpings drop onto it one after another as it tips up. What came out
 * is written under the plate, by the screen. Each helping is a button that
 * draws that one part again, leaving the others as they are.
 *
 * The 3D is plain CSS: a perspective on the box, the plate tilted back with
 * rotateX, and two darker discs behind it for its thickness. The spin and
 * the tip-up are transforms on their own layers, and the shine sits on a
 * layer that doesn't turn, since the light doesn't move when the plate does.
 * The flicker is a handful of timers that swap one small photo or name.
 */

export type PlateFood =
  | { kind: 'dish'; items: ReelItem[]; winner: { name: string; img: string | null } | null }
  | {
      kind: 'combo'
      parts: {
        type: ComponentType
        items: ReelItem[]
        winnerName: string | null
        /** A locked part keeps what it has through the spin. */
        locked: boolean
        /** Goes up when this part is drawn; tells which names to hide. */
        spinKey: number
      }[]
      /** Draw this one part again; the helpings on the plate are its buttons. */
      onRedraw: (type: ComponentType) => void
      /**
       * A real-looking photo of a whole meal, when there is one
       * (services/comboPhotos.ts), and the meal it's of (mealKey). It
       * arrives late and may be of a meal that's no longer on the plate, so
       * it's only shown over the helpings it matches.
       */
      photo: { key: string; url: string } | null
    }

/**
 * Whole turns per draw. Whole, so the names on a divided plate end upright.
 * The divided plate turns more: with nothing to read on it, speed is the
 * whole show.
 */
const TURNS = { dish: 5, combo: 9 }

const PART_LABEL: Record<ComponentType, string> = { protein: 'חלבון', carb: 'פחמימה', veg: 'ירק' }

export function Plate({
  size,
  food,
  spinKey,
  spinning,
  durationMs,
  ariaLabel,
}: {
  /** The plate's diameter, in px. */
  size: number
  food: PlateFood
  /** Goes up by one for every draw; a change is what starts a spin. */
  spinKey: number
  spinning: boolean
  durationMs: number
  ariaLabel: string
}) {
  const [turn, setTurn] = useState(0)
  // What's flickering past mid-spin: an index into each list, or null when
  // the plate shows the real result.
  const [flicker, setFlicker] = useState<number | null>(null)
  const lastKey = useRef(spinKey)
  const kind = food.kind
  // What's actually on the plate. It trails the draw on purpose: the old
  // helpings stay through the spin (a bare white plate looks the same at any
  // angle, so there'd be nothing to see turning), and the new ones are
  // served when it stops.
  const live = food.kind === 'combo' ? food.parts : NO_PARTS
  const liveKey = live.map((p) => `${p.type}:${p.spinKey}:${p.winnerName}`).join(',')
  const [served, setServed] = useState(live)
  useEffect(() => {
    if (!spinning) setServed(live)
  }, [spinning, liveKey])

  useEffect(() => {
    if (spinKey === lastKey.current) return
    lastKey.current = spinKey
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    setTurn((t) => t + TURNS[kind] * 360)
    // A plated meal just turns with what's on it, so nothing to swap.
    if (kind === 'combo') return
    // Swaps come fast at first and further and further apart, in step with
    // the plate slowing down; the last one, a little before it stops, is the
    // winner itself.
    const timers: number[] = []
    let at = 0
    let gap = 70
    let i = Math.floor(Math.random() * 1000)
    while (at < durationMs - 600) {
      const index = i++
      timers.push(window.setTimeout(() => setFlicker(index), at))
      at += gap
      gap *= 1.13
    }
    timers.push(window.setTimeout(() => setFlicker(null), durationMs - 450))
    return () => {
      timers.forEach((t) => window.clearTimeout(t))
      setFlicker(null)
    }
  }, [spinKey])

  const pick = (items: ReelItem[]) => (flicker === null || items.length === 0 ? null : items[flicker % items.length])

  const landed =
    !spinning &&
    (food.kind === 'dish' ? !!food.winner : food.parts.length > 0 && food.parts.every((p) => p.winnerName))

  const well = (
    <PlateFace
      food={food}
      size={size}
      dish={food.kind === 'dish' ? (pick(food.items) ?? food.winner) : null}
      parts={served}
      disabled={spinning}
    />
  )

  return (
    <div className="plate" style={{ height: size, '--d': `${size}px` } as CSSProperties} role={food.kind === 'dish' ? 'img' : 'group'} aria-label={ariaLabel}>
      <div className={`plate__tilt${landed ? ' plate__tilt--up' : ''}`}>
        <div className="plate__shadow" />
        <div className="plate__edge plate__edge--2" />
        <div className="plate__edge" />
        <div
          className="plate__spin"
          style={{
            transform: `rotate(${turn}deg)`,
            // The same even slowing-down as the reels (see Reel.tsx).
            transition: spinning ? `transform ${durationMs}ms cubic-bezier(0.33, 0.67, 0.67, 1)` : 'none',
          }}
        >
          <div className="plate__disc">
            <div className="plate__well">{well}</div>
          </div>
        </div>
        <div className="plate__gloss" />
      </div>
    </div>
  )
}

type ComboPart = Extract<PlateFood, { kind: 'combo' }>['parts'][number]

const NO_PARTS: ComboPart[] = []

/**
 * Where a helping goes. A whole meal is plated the usual way: the carb as a
 * bed at the back, the protein in front on the right, the veg in front on
 * the left. Two parts sit side by side and one has the plate to itself.
 */
function placeOf(part: ComboPart, index: number, count: number) {
  if (count === 1) return 'solo'
  if (count === 2) return index === 0 ? 'right' : 'left'
  return part.type === 'carb' ? 'back' : part.type === 'protein' ? 'front-right' : 'front-left'
}

/**
 * What's on the plate, without the plate: the photo of a full meal, or the
 * helpings of a built one, each a button. Shared by the plate and by the
 * microwave (Microwave.tsx), which serve the same food in different ways.
 */
export function PlateFace({
  food,
  size,
  dish,
  parts,
  disabled,
}: {
  food: PlateFood
  size: number
  /** A full meal: the photo to show right now (a flicker, or the winner). */
  dish: { img?: string | null } | null
  /** A built meal: the helpings on the plate right now (see `served`). */
  parts: ComboPart[]
  disabled: boolean
}) {
  if (food.kind === 'dish') {
    return dish?.img ? (
      <img className="plate__food" src={dish.img} alt="" decoding="sync" />
    ) : (
      <span className="plate__empty">
        <Icon name="dish" size={Math.round(size * 0.2)} />
      </span>
    )
  }
  const onPlate = parts.map((p) => p.winnerName)
  const photo =
    food.photo && onPlate.every((n) => n) && food.photo.key === mealKey(onPlate as string[]) ? food.photo.url : null
  return (
    <div className="plate__meal">
      {parts.map((part, i) => {
        const name = part.winnerName
        return (
          <button
            key={part.type}
            type="button"
            className={`plate__pile plate__pile--${placeOf(part, i, parts.length)}`}
            disabled={disabled || part.locked || !name}
            aria-label={name ? `${name}. להגריל רק ${PART_LABEL[part.type]} מחדש` : PART_LABEL[part.type]}
            onClick={() => food.onRedraw(part.type)}
          >
            {/* Keyed by the draw, so a new helping mounts fresh and plays
                its entrance, while the parts that weren't drawn stay put. */}
            {name && (
              <span key={part.spinKey} className="plate__serving" style={{ '--i': i } as CSSProperties}>
                <FoodPile name={name} type={part.type} />
              </span>
            )}
          </button>
        )
      })}
      {/* The photo fades in over the drawn helpings when it's ready. It
          doesn't take taps, so the helpings under it still work. */}
      {photo && <img key={photo} className="plate__photo" src={photo} alt="" />}
    </div>
  )
}
