import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { PlateFace } from './Plate'
import type { PlateFood } from './Plate'

/**
 * A third face for the roulette, here to be tried next to the slot machine
 * and the plate: the draw as heating a plate up.
 *
 * The plate waits in front of an open microwave. Drawing sends it inside,
 * the light comes on, the door shuts for three seconds while the plate turns
 * and the clock counts down, then the door opens with a puff of steam and
 * the plate comes back out to the front, big, with what was drawn on it.
 *
 * Like the reel and the plate, it only shows a decision that was already
 * made. What's on the plate is swapped while the door is shut, which is the
 * whole trick: nobody sees it change.
 *
 * It's one `data-phase` attribute and CSS: every phase is a transform or an
 * opacity on its own layer (theme.css, "The microwave"). The plate is a
 * sibling of the oven, not inside it, so that it can be both behind the door
 * while it cooks and in front of everything when it's served; its z-index is
 * what moves it between the two.
 */

type Phase = 'rest' | 'in' | 'cook' | 'open' | 'serve'

/** The plate's way in; the door starts to shut when it's there. */
const IN_MS = 650
/** How long the door stays shut. */
const SHUT_MS = 3000
/** The door's swing (theme.css) and then its time shut. */
const COOK_MS = 350 + SHUT_MS
/** Door open and steam out, before the plate starts forward. */
const OPEN_MS = 700
/** The plate's way out to the front. */
const SERVE_MS = 900

/** From the tap to the plate standing in front with the result. */
export const MICROWAVE_MS = IN_MS + COOK_MS + OPEN_MS + SERVE_MS

export function Microwave({
  size,
  food,
  spinKey,
  spinning,
  ariaLabel,
}: {
  /** The height of the whole scene, in px; everything scales with it. */
  size: number
  food: PlateFood
  /** Goes up by one for every draw; a change is what starts the show. */
  spinKey: number
  spinning: boolean
  ariaLabel: string
}) {
  const [phase, setPhase] = useState<Phase>('rest')
  // Seconds left on the oven's clock, while it runs.
  const [left, setLeft] = useState<number | null>(null)
  const lastKey = useRef(spinKey)

  // What the plate is carrying. It trails the real result on purpose: the
  // plate goes in with the old food on it and the new food is put on it
  // behind the shut door.
  const live = { dish: food.kind === 'dish' ? food.winner : null, parts: food.kind === 'combo' ? food.parts : [] }
  const liveRef = useRef(live)
  liveRef.current = live
  const liveKey = `${live.dish?.name}|${live.dish?.img}|${live.parts.map((p) => `${p.type}:${p.spinKey}:${p.winnerName}`).join(',')}`
  const [carried, setCarried] = useState(live)
  useEffect(() => {
    if (!spinning) setCarried(liveRef.current)
  }, [spinning, liveKey])

  useEffect(() => {
    if (spinKey === lastKey.current) return
    lastKey.current = spinKey
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const timers: number[] = []
    const at = (ms: number, run: () => void) => timers.push(window.setTimeout(run, ms))
    setPhase('in')
    at(IN_MS, () => setPhase('cook'))
    const shut = IN_MS + 350
    at(shut, () => {
      setLeft(SHUT_MS / 1000)
      setCarried(liveRef.current)
    })
    for (let sec = 1; sec < SHUT_MS / 1000; sec++) at(shut + sec * 1000, () => setLeft(SHUT_MS / 1000 - sec))
    at(shut + SHUT_MS, () => {
      setLeft(0)
      setPhase('open')
    })
    at(IN_MS + COOK_MS + OPEN_MS, () => {
      setLeft(null)
      setPhase('serve')
    })
    return () => {
      timers.forEach((t) => window.clearTimeout(t))
      setPhase('rest')
      setLeft(null)
    }
  }, [spinKey])

  return (
    <div
      className="mw"
      data-phase={phase}
      style={{ height: size, '--d': `${size}px` } as CSSProperties}
      role={food.kind === 'dish' ? 'img' : 'group'}
      aria-label={ariaLabel}
    >
      <div className="mw__body">
        <div className="mw__cavity" />
        <div className="mw__doorwrap">
          <div className="mw__door">
            <span className="mw__handle" />
          </div>
        </div>
        <div className="mw__panel" aria-hidden>
          <span className="mw__clock">{left === null ? '0:00' : `0:0${left}`}</span>
          <span className="mw__keys">
            <i />
            <i />
            <i />
            <i />
            <i />
            <i />
          </span>
          <span className="mw__knob" />
        </div>
      </div>
      <div className="mw__steam mw__steam--door" aria-hidden>
        <i />
        <i />
        <i />
      </div>
      <div className="mw__plate">
        <div className="mw__turn">
          <div className="plate__disc">
            <div className="plate__well">
              <PlateFace
                food={food}
                size={size * 0.8}
                dish={carried.dish}
                parts={carried.parts}
                disabled={spinning}
              />
            </div>
          </div>
        </div>
        <div className="mw__steam mw__steam--plate" aria-hidden>
          <i />
          <i />
          <i />
        </div>
      </div>
    </div>
  )
}
