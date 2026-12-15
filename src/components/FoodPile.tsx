import { memo, useId } from 'react'
import type { ReactNode } from 'react'
import { foodLook } from '../engine/food-look'
import type { FoodLook } from '../engine/food-look'
import { makeRng, seedFrom } from '../engine/rng'
import type { Rng } from '../engine/rng'
import type { ComponentType } from '../types'

/**
 * One helping of a component, drawn as food: a mound of rice, meat cubes in
 * gravy, a chopped salad. Components have no photos, so this is what puts a
 * served meal on the roulette's plate instead of three names.
 *
 * engine/food-look.ts says what a name looks like (a shape and its
 * colours); this draws it, as plain SVG. The depth is all painted in: every
 * piece is laid over its own shadow, pieces further back are drawn first,
 * and a mound gets one soft light-to-dark wash over the whole of it. No
 * filters and nothing animated in here, so a helping is painted once and
 * then only moved around by its parent's transforms.
 *
 * The scatter is seeded by the name, so "אורז לבן" is the same heap of rice
 * every time it comes up rather than reshuffling on every render.
 */

const R = 40

const f = (n: number) => Math.round(n * 10) / 10

/** Points spread evenly over a disc, furthest back first. */
function scatter(rng: Rng, count: number, radius: number) {
  const pts = Array.from({ length: count }, () => {
    const a = rng.next() * Math.PI * 2
    const d = Math.sqrt(rng.next()) * radius
    return { x: Math.cos(a) * d, y: Math.sin(a) * d }
  })
  return pts.sort((p, q) => p.y - q.y)
}

/** A closed, slightly lumpy outline: nothing on a plate is a perfect circle. */
function blob(rng: Rng, radius: number, lumpiness = 0.08, points = 14) {
  const ring = Array.from({ length: points }, (_, i) => {
    const a = (i / points) * Math.PI * 2
    const d = radius * (1 + (rng.next() - 0.5) * 2 * lumpiness)
    return [Math.cos(a) * d, Math.sin(a) * d]
  })
  const mid = (i: number) => {
    const [x1, y1] = ring[i]
    const [x2, y2] = ring[(i + 1) % points]
    return [(x1 + x2) / 2, (y1 + y2) / 2]
  }
  let d = `M${f(mid(points - 1)[0])},${f(mid(points - 1)[1])}`
  for (let i = 0; i < points; i++) {
    const [mx, my] = mid(i)
    d += `Q${f(ring[i][0])},${f(ring[i][1])} ${f(mx)},${f(my)}`
  }
  return d + 'Z'
}

const SHADOW = 'rgba(0,0,0,0.2)'

function draw(look: FoodLook, rng: Rng, vol: string): ReactNode[] {
  const out: ReactNode[] = []
  let k = 0
  const add = (node: ReactNode) => out.push(<g key={k++}>{node}</g>)
  const tones = [look.shade, look.base, look.base, look.light]
  const tone = () => rng.pick(tones)
  const size = look.size ?? 1
  const spin = () => f(rng.next() * 360)

  /** The soft shadow a heap casts on the plate. */
  const ground = (radius = R) => add(<ellipse cx={1} cy={5} rx={radius + 2} ry={radius * 0.95} fill={SHADOW} />)
  /** A solid heap to scatter pieces over, and the wash that rounds it. */
  const heap = (color: string, radius = R, lumps = 0.08) => {
    const d = blob(rng, radius, lumps)
    add(<path d={d} fill={color} />)
    return d
  }
  const wash = (d: string) => add(<path d={d} fill={`url(#${vol})`} />)

  switch (look.shape) {
    case 'grains': {
      ground()
      const d = heap(look.shade)
      for (const p of scatter(rng, 150, R - 3)) {
        add(<ellipse cx={f(p.x)} cy={f(p.y)} rx={2.7} ry={1.15} fill={tone()} transform={`rotate(${spin()} ${f(p.x)} ${f(p.y)})`} />)
      }
      wash(d)
      break
    }
    case 'pearls': {
      ground()
      const d = heap(look.shade)
      const r = 1.9 * size
      for (const p of scatter(rng, size < 1 ? 190 : 120, R - 2)) {
        add(<circle cx={f(p.x)} cy={f(p.y)} r={f(r * (0.8 + rng.next() * 0.4))} fill={tone()} />)
      }
      wash(d)
      break
    }
    case 'mound': {
      ground()
      const d = heap(look.base, R - 2, 0.05)
      // The marks a spoon leaves: a few arcs, light on one side and dark on
      // the other.
      for (const [r, a] of [[26, -30], [17, 150], [9, 20]] as const) {
        add(<path d={`M${-r},0 A${r},${r * 0.8} 0 0 1 ${r},0`} fill="none" stroke={look.shade} strokeWidth={2.2} strokeLinecap="round" opacity={0.55} transform={`rotate(${a})`} />)
        add(<path d={`M${-r},-2 A${r},${r * 0.8} 0 0 1 ${r},-2`} fill="none" stroke={look.light} strokeWidth={1.6} strokeLinecap="round" opacity={0.8} transform={`rotate(${a})`} />)
      }
      wash(d)
      break
    }
    case 'noodles': {
      ground()
      const d = heap(look.shade, R - 2)
      const inside = () => scatter(rng, 1, R - 6)[0]
      for (let i = 0; i < 30; i++) {
        const [a, b, c, e] = [inside(), inside(), inside(), inside()]
        const path = `M${f(a.x)},${f(a.y)} C${f(b.x)},${f(b.y)} ${f(c.x)},${f(c.y)} ${f(e.x)},${f(e.y)}`
        add(<path d={path} fill="none" stroke={look.shade} strokeWidth={4.2} strokeLinecap="round" />)
        add(<path d={path} fill="none" stroke={i % 3 ? look.base : look.light} strokeWidth={3} strokeLinecap="round" />)
      }
      wash(d)
      break
    }
    case 'sticks': {
      // Loose pieces each cast their own shadow; one big shadow under the
      // lot read as a grey plate, so only a sauce gets one.
      if (look.sauce) ground(R - 2)
      if (look.sauce) add(<path d={blob(rng, R - 2, 0.1)} fill={look.sauce} />)
      const len = 15
      const th = 2.9 * size
      const rx = size > 1 ? 1 : th / 2
      for (const p of scatter(rng, look.sauce ? 30 : 46, R - 12)) {
        const a = spin()
        add(
          <g transform={`translate(${f(p.x)} ${f(p.y)}) rotate(${a})`}>
            <rect x={-len / 2} y={-th / 2 + 1.5} width={len} height={th} rx={rx} fill={SHADOW} />
            <rect x={-len / 2} y={-th / 2} width={len} height={th} rx={rx} fill={tone()} stroke={look.shade} strokeWidth={0.5} />
            <rect x={-len / 2 + 1.5} y={-th / 2 + 0.6} width={len - 3} height={th * 0.28} rx={0.5} fill={look.light} opacity={0.7} />
          </g>,
        )
      }
      break
    }
    case 'chunks': {
      for (const p of scatter(rng, 26, R - 10)) {
        const fill = look.accent && rng.next() < 0.4 ? look.accent : rng.next() < 0.5 ? look.base : look.light
        add(
          <g transform={`translate(${f(p.x)} ${f(p.y)}) rotate(${spin()})`}>
            <rect x={-6.5} y={-4.5} width={13} height={11} rx={3} fill={SHADOW} />
            <rect x={-6.5} y={-6} width={13} height={11} rx={3} fill={fill} stroke={look.shade} strokeWidth={1.1} />
            <rect x={-4.5} y={-4.5} width={6} height={3} rx={1.5} fill="#fff" opacity={0.3} />
          </g>,
        )
      }
      break
    }
    case 'cubes': {
      ground()
      add(<path d={blob(rng, R - 1, 0.1)} fill={look.sauce ?? look.shade} />)
      add(<path d={blob(rng, R - 9, 0.12)} fill="#fff" opacity={0.08} />)
      for (const p of scatter(rng, 10, R - 13)) {
        const tilt = f((rng.next() - 0.5) * 30)
        add(
          <g transform={`translate(${f(p.x)} ${f(p.y)}) rotate(${tilt})`}>
            <rect x={-7.5} y={-3} width={15} height={12} rx={2.5} fill="rgba(0,0,0,0.3)" />
            {/* The side of the cube, then its top: that's the whole 3D. */}
            <rect x={-7.5} y={-5} width={15} height={12} rx={2.5} fill={look.shade} />
            <rect x={-7.5} y={-8} width={15} height={11} rx={2.5} fill={rng.next() < 0.5 ? look.base : look.light} />
            <ellipse cx={-2} cy={-5} rx={3.6} ry={1.5} fill="#fff" opacity={0.28} />
          </g>,
        )
      }
      break
    }
    case 'fillet': {
      const shape = 'M-24,1 C-24,-13 4,-17 19,-10 C29,-5 28,8 17,12 C3,17 -24,14 -24,1Z'
      for (const [x, y, a] of [[-3, -11, -14], [4, 11, 10]] as const) {
        add(
          <g transform={`translate(${x} ${y}) rotate(${a})`}>
            <path d={shape} fill={SHADOW} transform="translate(1.5 4)" />
            <path d={shape} fill={look.shade} transform="translate(0 2)" />
            <path d={shape} fill={look.base} />
            <path d={shape} fill={look.light} opacity={0.55} transform="translate(-1 -2) scale(0.72)" />
            {look.marks &&
              [-13, -6, 1, 8, 15].map((mx) => (
                <line key={mx} x1={mx - 3} y1={-8} x2={mx + 3} y2={8} stroke={look.marks} strokeWidth={1.7} strokeLinecap="round" opacity={0.65} />
              ))}
          </g>,
        )
      }
      break
    }
    case 'cutlet': {
      ground(R - 6)
      const d = blob(rng, R - 5, 0.13, 11)
      add(<path d={d} fill={look.shade} transform="translate(0 2.5)" />)
      add(<path d={d} fill={look.base} />)
      // Breadcrumbs: specks of darker and lighter gold all over.
      for (const p of scatter(rng, 70, R - 10)) {
        add(<circle cx={f(p.x)} cy={f(p.y)} r={f(0.6 + rng.next())} fill={rng.next() < 0.5 ? look.shade : look.light} opacity={0.8} />)
      }
      wash(d)
      break
    }
    case 'logs': {
      for (const y of [-17, 0, 17]) {
        const a = f(-16 + (rng.next() - 0.5) * 10)
        add(
          <g transform={`translate(${f((rng.next() - 0.5) * 6)} ${y}) rotate(${a})`}>
            <rect x={-25} y={-4} width={50} height={13} rx={6.5} fill={SHADOW} />
            <rect x={-25} y={-6.5} width={50} height={13} rx={6.5} fill={look.shade} />
            <rect x={-25} y={-6.5} width={50} height={10.5} rx={5.2} fill={look.base} />
            <rect x={-19} y={-4.8} width={36} height={2.4} rx={1.2} fill={look.light} opacity={0.75} />
            {look.marks &&
              [-14, -5, 4, 13].map((mx) => (
                <line key={mx} x1={mx - 1.5} y1={-5.5} x2={mx + 1.5} y2={3.5} stroke={look.marks} strokeWidth={1.8} strokeLinecap="round" opacity={0.7} />
              ))}
          </g>,
        )
      }
      break
    }
    case 'crumbs': {
      ground()
      const d = heap(look.shade, R - 1, 0.1)
      for (const p of scatter(rng, 95, R - 4)) {
        add(<ellipse cx={f(p.x)} cy={f(p.y)} rx={f(1.8 + rng.next() * 1.8)} ry={f(1.4 + rng.next() * 1.3)} fill={tone()} transform={`rotate(${spin()} ${f(p.x)} ${f(p.y)})`} />)
      }
      wash(d)
      break
    }
    case 'florets': {
      for (const p of scatter(rng, 11, R - 14)) {
        add(
          <g transform={`translate(${f(p.x)} ${f(p.y)})`}>
            <ellipse cx={1} cy={7} rx={10} ry={6} fill={SHADOW} />
            <rect x={-2.5} y={2} width={5} height={9} rx={2} fill={look.accent ?? look.light} />
            {[[-6, 0], [6, 0], [0, -6], [-4, -5], [4, -5], [0, 1]].map(([cx, cy], i) => (
              <circle key={i} cx={cx} cy={cy} r={5.6} fill={look.shade} />
            ))}
            {[[-6, -1], [6, -1], [0, -7], [-4, -6], [4, -6], [0, 0]].map(([cx, cy], i) => (
              <circle key={i} cx={cx} cy={cy} r={4.3} fill={i % 2 ? look.base : look.light} />
            ))}
          </g>,
        )
      }
      break
    }
    case 'leaves': {
      const leaf = 'M0,-14 C10,-11 11,6 0,14 C-11,6 -10,-11 0,-14Z'
      for (const p of scatter(rng, 20, R - 15)) {
        const s = f(1.05 + rng.next() * 0.5)
        add(
          <g transform={`translate(${f(p.x)} ${f(p.y)}) rotate(${spin()}) scale(${s})`}>
            <path d={leaf} fill={SHADOW} transform="translate(1 2)" />
            <path d={leaf} fill={tone()} stroke={look.shade} strokeWidth={0.6} />
            <line x1={0} y1={-11} x2={0} y2={11} stroke={look.light} strokeWidth={0.9} opacity={0.8} />
          </g>,
        )
      }
      break
    }
    case 'peas': {
      ground()
      const d = heap(look.sauce ?? look.shade, R - 1, 0.1)
      for (const p of scatter(rng, 60, R - 6)) {
        add(
          <>
            <circle cx={f(p.x + 0.6)} cy={f(p.y + 1)} r={3} fill="rgba(0,0,0,0.25)" />
            <circle cx={f(p.x)} cy={f(p.y)} r={2.9} fill={rng.next() < 0.5 ? look.base : look.light} stroke={look.shade} strokeWidth={0.4} />
            <circle cx={f(p.x - 0.9)} cy={f(p.y - 0.9)} r={0.8} fill="#fff" opacity={0.6} />
          </>,
        )
      }
      wash(d)
      break
    }
    case 'slices': {
      const ring = Array.from({ length: 9 }, (_, i) => {
        const a = (i / 9) * Math.PI * 2
        return [Math.cos(a) * 22, Math.sin(a) * 22]
      })
      for (const [x, y] of [...ring, [0, 0]]) {
        add(
          <>
            <circle cx={f(x + 0.8)} cy={f(y + 1.4)} r={14} fill="rgba(0,0,0,0.2)" />
            <circle cx={f(x)} cy={f(y)} r={14} fill={look.base} stroke={look.shade} strokeWidth={1} />
            <circle cx={f(x)} cy={f(y)} r={9} fill="none" stroke={look.light} strokeWidth={0.8} opacity={0.6} />
            <circle cx={f(x)} cy={f(y)} r={4.5} fill="none" stroke={look.light} strokeWidth={0.7} opacity={0.5} />
          </>,
        )
      }
      break
    }
    case 'chopped': {
      const red = look.accent ?? '#d8402f'
      scatter(rng, 46, R - 9).forEach((p, i) => {
        const at = `translate(${f(p.x)} ${f(p.y)}) rotate(${spin()})`
        if (i % 5 === 4) {
          // A ring of red onion.
          add(<path d="M-7,0 A7,7 0 0 1 7,0" fill="none" stroke="#9b4f96" strokeWidth={1.8} strokeLinecap="round" transform={at} />)
        } else if (i % 2) {
          add(
            <g transform={at}>
              <path d="M-6,3 Q0,-9 6,3 Q0,6 -6,3Z" fill={SHADOW} transform="translate(0.8 1.6)" />
              <path d="M-6,3 Q0,-9 6,3 Q0,6 -6,3Z" fill={red} stroke="#a52a1e" strokeWidth={0.6} />
              <path d="M-3,1 Q0,-4 3,1" fill="none" stroke="#fff" strokeWidth={1} opacity={0.45} strokeLinecap="round" />
            </g>,
          )
        } else {
          add(
            <g transform={at}>
              <circle cx={0.8} cy={1.6} r={5.6} fill={SHADOW} />
              <circle r={5.6} fill={look.base} stroke={look.shade} strokeWidth={1.7} />
              <circle r={2.2} fill={look.light} />
            </g>,
          )
        }
      })
      break
    }
  }

  // The finishing touch some dishes have on top.
  switch (look.garnish) {
    case 'butter':
      add(
        <g transform="translate(4 -6) rotate(-12)">
          <rect x={-6} y={-3} width={12} height={9} rx={1.5} fill="#d9a521" />
          <rect x={-6} y={-5} width={12} height={8} rx={1.5} fill="#fbdf5c" />
          <rect x={-4.5} y={-4} width={6} height={2} rx={1} fill="#fff" opacity={0.6} />
        </g>,
      )
      break
    case 'herbs':
      for (const p of scatter(rng, 22, R - 12)) {
        add(<ellipse cx={f(p.x)} cy={f(p.y)} rx={1.6} ry={0.7} fill="#3f7d2b" transform={`rotate(${spin()} ${f(p.x)} ${f(p.y)})`} />)
      }
      break
    case 'garlic':
      for (const p of scatter(rng, 12, R - 12)) {
        add(<ellipse cx={f(p.x)} cy={f(p.y)} rx={1.9} ry={1.2} fill="#f6ecc9" stroke="#cbb983" strokeWidth={0.3} />)
      }
      break
    case 'croutons':
      for (const p of scatter(rng, 7, R - 16)) {
        add(
          <g transform={`translate(${f(p.x)} ${f(p.y)}) rotate(${f((rng.next() - 0.5) * 50)})`}>
            <rect x={-4} y={-1.5} width={8} height={7} rx={1} fill="#a86a2a" />
            <rect x={-4} y={-4} width={8} height={7} rx={1} fill="#e0b068" />
          </g>,
        )
      }
      for (const p of scatter(rng, 14, R - 12)) {
        add(<rect x={f(p.x)} y={f(p.y)} width={3.4} height={1.1} fill="#fff8dc" transform={`rotate(${spin()} ${f(p.x)} ${f(p.y)})`} />)
      }
      break
    case 'burrata':
      for (const p of scatter(rng, 5, R - 14)) {
        add(
          <>
            <circle cx={f(p.x)} cy={f(p.y)} r={4.6} fill="#d8402f" stroke="#a52a1e" strokeWidth={0.5} />
            <circle cx={f(p.x - 1.4)} cy={f(p.y - 1.4)} r={1.2} fill="#fff" opacity={0.6} />
          </>,
        )
      }
      add(
        <>
          <ellipse cx={1} cy={4} rx={13} ry={11} fill="rgba(0,0,0,0.25)" />
          <circle r={12} fill="#f1ede2" />
          <circle cx={-1} cy={-1.5} r={10} fill="#fffdf6" />
          <ellipse cx={-4} cy={-5} rx={4} ry={2.4} fill="#fff" />
        </>,
      )
      break
    case 'lemon':
      add(
        <g transform="translate(22 -22)">
          <circle cx={0.8} cy={1.5} r={9} fill={SHADOW} />
          <circle r={9} fill="#f7e56f" stroke="#e3bf2c" strokeWidth={1.6} />
          {[0, 60, 120].map((a) => (
            <line key={a} x1={-7} y1={0} x2={7} y2={0} stroke="#fff6b5" strokeWidth={0.9} transform={`rotate(${a})`} />
          ))}
        </g>,
      )
      break
    case 'feta':
      for (const p of scatter(rng, 11, R - 12)) {
        add(<rect x={f(p.x)} y={f(p.y)} width={f(3 + rng.next() * 2)} height={f(2.6 + rng.next() * 1.5)} rx={0.8} fill="#fffdf4" stroke="#dcd6c2" strokeWidth={0.3} transform={`rotate(${spin()} ${f(p.x)} ${f(p.y)})`} />)
      }
      for (const p of scatter(rng, 6, R - 14)) {
        add(<path d="M0,-4 C3,-3 3,2 0,4 C-3,2 -3,-3 0,-4Z" fill="#5fa23c" transform={`translate(${f(p.x)} ${f(p.y)}) rotate(${spin()})`} />)
      }
      break
    case 'drizzle':
      add(<path d="M-26,-12 C-12,-22 -6,2 6,-8 S24,-6 26,8 M-22,10 C-10,2 0,20 14,10" fill="none" stroke="#8fbf2f" strokeWidth={2.4} strokeLinecap="round" opacity={0.9} />)
      break
  }

  return out
}

export const FoodPile = memo(function FoodPile({ name, type }: { name: string; type: ComponentType }) {
  // The wash's gradient needs an id of its own: three helpings share a page.
  const vol = `vol-${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  const look = foodLook(name, type)
  return (
    <svg className="food-pile" viewBox="-50 -50 100 100" aria-hidden focusable="false">
      <defs>
        {/* Light from the top left, falling off to shade at the far edge:
            what turns a flat scatter into a heap. */}
        <radialGradient id={vol} cx="36%" cy="30%" r="75%">
          <stop offset="0" stopColor="#fff" stopOpacity="0.34" />
          <stop offset="0.5" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.22" />
        </radialGradient>
      </defs>
      {draw(look, makeRng(seedFrom(name)), vol)}
    </svg>
  )
})
