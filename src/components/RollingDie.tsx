import { useLayoutEffect, useRef, useState } from 'react'
import { DIE_THROW_MS, dieThrow } from '../engine/dieThrow'

/** Where the pips sit on each face, as cells of a 3×3 grid counted from 0. */
const FACES = [
  [4],
  [0, 1, 2, 6, 7, 8],
  [2, 6],
  [0, 2, 4, 6, 8],
  [2, 4, 6],
  [0, 2, 6, 8],
]

/** The die's side in px; the same as --die in theme.css. */
const SIDE = 28

const quarter = () => 90 * Math.floor(Math.random() * 4)

/**
 * A see-through die thrown across the space under the reel while the roulette
 * spins (engine/dieThrow.ts has the movement). The spin button already says so
 * in words, so this is only a picture, hidden from screen readers. The faces
 * go in pairs of opposites that add up to seven.
 */
export function RollingDie() {
  const dieRef = useRef<HTMLDivElement>(null)
  const shadowRef = useRef<HTMLDivElement>(null)
  // Turned beforehand, so it doesn't stop on the same number every time.
  const [turned] = useState(() => `rotateX(${quarter()}deg) rotateY(${quarter()}deg)`)

  useLayoutEffect(() => {
    // Without the animation it just lies there, which is how theme.css puts it.
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const frames = dieThrow()
    const timing: KeyframeAnimationOptions = { duration: DIE_THROW_MS, fill: 'both' }
    const running = [
      dieRef.current?.animate(
        frames.map((f) => ({
          offset: f.ms / DIE_THROW_MS,
          transform: `translate3d(${f.x * SIDE}px, ${(0.5 - f.y) * SIDE}px, 0) rotateY(-24deg) rotateZ(${f.spin}deg) rotateX(${f.tumble}deg)`,
        })),
        timing,
      ),
      // The higher the die, the wider and fainter its shadow.
      shadowRef.current?.animate(
        frames.map((f) => ({
          offset: f.ms / DIE_THROW_MS,
          opacity: Math.max(0.15, 1 - (f.y - 0.5) * 0.75),
          transform: `translate3d(${f.x * SIDE}px, 0, 0) rotateX(90deg) scale(${1 + (f.y - 0.5) * 0.4})`,
        })),
        timing,
      ),
    ]
    return () => running.forEach((a) => a?.cancel())
  }, [])

  return (
    <div className="rolling-die" aria-hidden="true">
      <div className="rolling-die__table">
        <div ref={shadowRef} className="rolling-die__shadow" />
        <div ref={dieRef} className="rolling-die__cube">
          <div className="rolling-die__cube" style={{ transform: turned }}>
            {FACES.map((pips, face) => (
              <div key={face} className="rolling-die__side">
                <div className="rolling-die__face">
                  {pips.map((cell) => (
                    <i key={cell} style={{ gridArea: `${Math.floor(cell / 3) + 1} / ${(cell % 3) + 1}` }} />
                  ))}
                </div>
                {/* The same side seen from inside, through the die. */}
                <div className="rolling-die__face rolling-die__face--inside" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
