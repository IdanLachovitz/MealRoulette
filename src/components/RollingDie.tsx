/** Where the pips sit on each face, as cells of a 3×3 grid counted from 0. */
const FACES = [
  [4],
  [0, 1, 2, 6, 7, 8],
  [2, 6],
  [0, 2, 4, 6, 8],
  [2, 4, 6],
  [0, 2, 6, 8],
]

/**
 * A die tumbling in place while the roulette spins. The spin button already
 * says so in words, so this is only a picture, hidden from screen readers.
 * A real cube turned by CSS (theme.css), so nothing runs beside the reel's own
 * animation. The faces go in pairs of opposites that add up to seven.
 */
export function RollingDie() {
  return (
    <div className="rolling-die" aria-hidden="true">
      <div className="rolling-die__hop">
        <div className="rolling-die__cube">
          {FACES.map((pips, face) => (
            <div key={face} className="rolling-die__face">
              {pips.map((cell) => (
                <i key={cell} style={{ gridArea: `${Math.floor(cell / 3) + 1} / ${(cell % 3) + 1}` }} />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
