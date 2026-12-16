/**
 * The roulette's plate as a real 3D model (Three.js), for the combo screen.
 *
 * A stoneware plate turned on a lathe from one profile (well, slope, broad
 * rim, rounded lip, underside and foot ring), glazed with a speckled
 * texture painted on a canvas, lit from the top left with soft studio
 * reflections, and standing on an invisible floor that only catches its
 * shadow, so it sits on the app's own background. On every spin it lifts a
 * little, turns three times and settles; the speckles and the uneven glaze
 * turn with it against light that stays put, so the turn is plain to see.
 *
 * The meal's picture is an ordinary <img> laid over the plate's well, not a
 * texture on the model: the picture usually comes straight from
 * Pollinations (quickMealPicture in sync/ai.ts), which serves a plain image
 * but refuses the cross-origin request WebGL would need to read it. The
 * camera never moves, so the well is projected once (per size) and the
 * picture is shaped to the ellipse it makes on screen.
 *
 * It only draws while something moves (a spin, a resize, a theme change),
 * so an idle plate costs nothing. Loaded lazily (see RouletteScreen), so
 * Three.js is only downloaded once the combo screen is opened, and if the
 * phone can't do WebGL, `fallback` (the flat CSS plate) shows instead.
 */
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'

/** The plate's radius is 1; the well (where the picture goes) is flat out to here. */
const WELL_R = 0.6
/** Height of the well's floor above the table. */
const WELL_Y = 0.07
/** How far above horizontal the camera looks down at the plate. */
const CAMERA_PITCH = (46 * Math.PI) / 180
const FOV = 26
/** How far out from the centre the meal's picture reaches, leaving the rim showing round it. */
const PHOTO_R = 0.82
/**
 * How far the canvas reaches past the plate's box on each side, as a share
 * of the box. The shadow falls to the right of and below the plate, and with
 * the canvas exactly the box's size it ran off the canvas edge and was cut
 * in a straight line. The plate keeps its size; only the canvas grows, and
 * its outer edge fades (theme.css) so the shadow never ends in a line.
 */
const PAD_X = 0.18
const PAD_Y = 0.12

/** The cross-section of the plate, from the centre of the well out and back underneath. */
function plateProfile(): THREE.Vector2[] {
  const p = (r: number, y: number) => new THREE.Vector2(r, y)
  const top = [
    p(0, WELL_Y),
    p(WELL_R * 0.5, WELL_Y),
    p(WELL_R, WELL_Y + 0.003),
    p(0.64, WELL_Y + 0.012),
    p(0.68, WELL_Y + 0.045),
    p(0.72, WELL_Y + 0.085),
    p(0.77, WELL_Y + 0.105),
    p(0.86, WELL_Y + 0.115),
    p(0.93, WELL_Y + 0.12),
  ]
  // The lip, rounded over.
  const lip: THREE.Vector2[] = []
  const cx = 0.975
  const cy = WELL_Y + 0.1
  const rad = 0.024
  for (let i = 0; i <= 8; i++) {
    const a = Math.PI / 2 - (i / 8) * Math.PI
    lip.push(p(cx + Math.cos(a) * rad * 1.15, cy + Math.sin(a) * rad))
  }
  const under = [
    p(0.95, WELL_Y + 0.06),
    p(0.82, WELL_Y + 0.03),
    p(0.62, 0.025),
    p(0.56, 0.0),
    p(0.52, 0.0),
    p(0.5, 0.015),
    p(0, 0.015),
  ]
  return [...top, ...lip, ...under].reverse()
}

/** Gives the lathe mesh a top-down texture mapping, so the speckles aren't stretched round the plate. */
function planarUv(geometry: THREE.BufferGeometry) {
  const pos = geometry.attributes.position
  const uv = new Float32Array(pos.count * 2)
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = pos.getX(i) / 2 + 0.5
    uv[i * 2 + 1] = pos.getZ(i) / 2 + 0.5
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
}

/** A small deterministic random, so the plate has the same speckles every time. */
function seeded(seed: number) {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** The glaze, painted once per theme: base colour, a few soft pools of thicker glaze, speckles, and bare clay at the lip. */
function glazeTexture(colors: { glaze: string; pool: string; speck: string; clay: string }) {
  const size = 1024
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  const c = size / 2
  ctx.fillStyle = colors.glaze
  ctx.fillRect(0, 0, size, size)
  const rnd = seeded(11)

  // Uneven glaze: a few long, faint pools on the rim, where they show.
  for (let i = 0; i < 5; i++) {
    const a = rnd() * Math.PI * 2
    const r = (0.78 + rnd() * 0.12) * c
    const x = c + Math.cos(a) * r
    const y = c + Math.sin(a) * r
    const g = ctx.createRadialGradient(x, y, 0, x, y, c * (0.22 + rnd() * 0.14))
    g.addColorStop(0, colors.pool)
    g.addColorStop(1, 'transparent')
    ctx.globalAlpha = 0.35
    ctx.fillStyle = g
    ctx.fillRect(0, 0, size, size)
  }

  // Speckles, sized for a plate a few hundred pixels across on screen.
  ctx.fillStyle = colors.speck
  for (let i = 0; i < 460; i++) {
    const a = rnd() * Math.PI * 2
    const r = Math.sqrt(rnd()) * c
    const dot = 1.8 + rnd() * rnd() * 4.5
    ctx.globalAlpha = 0.45 + rnd() * 0.5
    ctx.beginPath()
    ctx.arc(c + Math.cos(a) * r, c + Math.sin(a) * r, dot, 0, Math.PI * 2)
    ctx.fill()
  }

  // Bare clay at the very edge of the lip.
  ctx.globalAlpha = 1
  ctx.strokeStyle = colors.clay
  ctx.lineWidth = c * 0.03
  ctx.beginPath()
  ctx.arc(c, c, c * 0.985, 0, Math.PI * 2)
  ctx.stroke()

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

function cssVar(name: string, fallback: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
}

/** cubic-bezier(0.16, 0.7, 0.18, 1), the CSS plate's spin curve: a fast start and a long, soft stop. */
function spinEase(t: number) {
  // Solves the bezier's x for t by bisection; plenty precise for a 3 s spin.
  const bez = (a: number, b: number, s: number) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3
  let lo = 0
  let hi = 1
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2
    if (bez(0.16, 0.18, mid) < t) lo = mid
    else hi = mid
  }
  return bez(0.7, 1, (lo + hi) / 2)
}

/** Up quickly, hovers, down at the end: the lift while it spins. */
function liftCurve(t: number) {
  if (t < 0.12) return Math.sin((t / 0.12) * (Math.PI / 2))
  if (t > 0.78) return Math.cos(((t - 0.78) / 0.22) * (Math.PI / 2))
  return 1
}

export interface Plate3DProps {
  /** Goes up with every spin; a change starts one. */
  spinKey: number
  spinMs: number
  /** The meal's picture, shown in the well. */
  photo: string | null
  /** Shows a soft glow in the well while the picture is on its way. */
  loading: boolean
  dark: boolean
  /** Shown instead when the phone can't draw WebGL. */
  fallback: ReactNode
  /** Tapping the meal's picture: shows it full size. */
  onOpenPhoto?: () => void
}

export default function Plate3D({ spinKey, spinMs, photo, loading, dark, fallback, onOpenPhoto }: Plate3DProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)
  // Where the well lands on screen, as percentages of the plate box.
  const [well, setWell] = useState<{ left: number; top: number; width: number; height: number } | null>(null)
  const api = useRef<{ spin: () => void; setTheme: (dark: boolean) => void } | null>(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' })
    } catch {
      setFailed(true)
      return
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.NeutralToneMapping
    renderer.toneMappingExposure = 0.9
    renderer.shadowMap.enabled = true
    // VSM, for a shadow that blurs with distance like a real soft one;
    // PCF's edge stayed hard and read as a second plate beside the first.
    renderer.shadowMap.type = THREE.VSMShadowMap
    renderer.domElement.style.display = 'block'
    // Faded in once the first frame is drawn (see draw), so the plate never
    // shows half set up.
    renderer.domElement.style.opacity = '0'
    renderer.domElement.style.transition = 'opacity 0.25s ease'
    renderer.domElement.className = 'plate3d__canvas'
    Object.assign(renderer.domElement.style, {
      left: `${-PAD_X * 100}%`,
      top: `${-PAD_Y * 100}%`,
      width: `${(1 + 2 * PAD_X) * 100}%`,
      height: `${(1 + 2 * PAD_Y) * 100}%`,
    })
    host.prepend(renderer.domElement)

    const scene = new THREE.Scene()
    const pmrem = new THREE.PMREMGenerator(renderer)
    const envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    scene.environment = envMap
    scene.environmentIntensity = 0.55

    const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 50)

    // Light from the top left, a little in front, casting the plate's shadow.
    const key = new THREE.DirectionalLight(0xfff6ea, 1.5)
    key.position.set(-2.6, 4.2, 1.6)
    key.castShadow = true
    key.shadow.mapSize.set(512, 512)
    key.shadow.radius = 14
    key.shadow.blurSamples = 20
    key.shadow.bias = -0.0008
    Object.assign(key.shadow.camera, { left: -1.8, right: 1.8, top: 1.8, bottom: -1.8, near: 1, far: 12 })
    scene.add(key)
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7a68, 0.3))

    // A floor that shows nothing but the shadow.
    const floorMaterial = new THREE.ShadowMaterial({ opacity: 0.26 })
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), floorMaterial)
    floor.rotation.x = -Math.PI / 2
    floor.receiveShadow = true
    scene.add(floor)

    const geometry = new THREE.LatheGeometry(plateProfile(), 160)
    planarUv(geometry)
    const material = new THREE.MeshPhysicalMaterial({
      roughness: 0.42,
      clearcoat: 0.55,
      clearcoatRoughness: 0.28,
      side: THREE.DoubleSide,
    })
    const plate = new THREE.Mesh(geometry, material)
    // Casts only: the room reflections already shade the plate itself, and
    // VSM on its own surface would streak.
    plate.castShadow = true
    const lift = new THREE.Group()
    lift.add(plate)
    scene.add(lift)

    let glaze: THREE.Texture | null = null
    const setTheme = (isDark: boolean) => {
      glaze?.dispose()
      glaze = glazeTexture({
        glaze: cssVar('--plate-china', isDark ? '#38332e' : '#f2eee8'),
        pool: cssVar('--plate-china-lo', isDark ? '#2a2622' : '#e3ddd4'),
        speck: cssVar('--plate-speck', isDark ? '#c8b9a5' : '#5e4e3e'),
        clay: cssVar('--plate-edge', isDark ? '#5a4d40' : '#b5a690'),
      })
      material.map = glaze
      material.needsUpdate = true
      floorMaterial.opacity = isDark ? 0.5 : 0.26
      requestDraw()
    }

    // Draws on demand: one frame for a still change, a loop while spinning.
    let frame = 0
    let spinStart = -1
    let baseTurn = 0
    const draw = () => {
      frame = 0
      if (spinStart >= 0) {
        const t = Math.min(1, (performance.now() - spinStart) / spinMs)
        plate.rotation.y = baseTurn - spinEase(t) * Math.PI * 6
        lift.position.y = liftCurve(t) * 0.07
        if (t >= 1) {
          spinStart = -1
          baseTurn = plate.rotation.y % (Math.PI * 2)
        } else {
          frame = requestAnimationFrame(draw)
        }
      }
      renderer.render(scene, camera)
      renderer.domElement.style.opacity = '1'
    }
    const requestDraw = () => {
      if (!frame) frame = requestAnimationFrame(draw)
    }

    const fit = () => {
      const w = host.clientWidth
      const h = host.clientHeight
      if (!w || !h) return
      const cw = w * (1 + 2 * PAD_X)
      const ch = h * (1 + 2 * PAD_Y)
      renderer.setSize(cw, ch, false)
      // Framed for the plate's box (the plate, radius 1 plus a margin for
      // the lift, fills the box's width), then the view widened to the
      // bigger canvas around it, so the plate stays the same size.
      const halfWidth = 1.12
      const tanHalf = Math.tan((FOV * Math.PI) / 360)
      const dist = halfWidth / (tanHalf * (w / h))
      camera.aspect = cw / ch
      camera.fov = (2 * Math.atan(tanHalf * (ch / h)) * 180) / Math.PI
      camera.position.set(0, Math.sin(CAMERA_PITCH) * dist, Math.cos(CAMERA_PITCH) * dist)
      camera.lookAt(0, 0.02, 0.06)
      camera.updateProjectionMatrix()
      camera.updateMatrixWorld()

      // The well's outline on screen, for the picture laid over it, as
      // percentages of the plate's box (not of the bigger canvas).
      const toScreen = (x: number, z: number) => {
        const v = new THREE.Vector3(x, WELL_Y, z).project(camera)
        return {
          x: ((((v.x + 1) / 2) * cw - PAD_X * w) / w) * 100,
          y: ((((1 - v.y) / 2) * ch - PAD_Y * h) / h) * 100,
        }
      }
      // The picture covers the well and the slope up to the rim, not just
      // the flat well: at the well's size the meal was too small to make out.
      const r = PHOTO_R
      const l = toScreen(-r, 0)
      const rt = toScreen(r, 0)
      const far = toScreen(0, -r)
      const near = toScreen(0, r)
      setWell({ left: l.x, top: far.y, width: rt.x - l.x, height: near.y - far.y })
      requestDraw()
    }

    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
    api.current = {
      spin: () => {
        if (reduceMotion) return
        spinStart = performance.now()
        requestDraw()
      },
      setTheme,
    }

    setTheme(dark)
    const observer = new ResizeObserver(fit)
    observer.observe(host)
    fit()

    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      api.current = null
      renderer.domElement.remove()
      geometry.dispose()
      material.dispose()
      glaze?.dispose()
      floor.geometry.dispose()
      floorMaterial.dispose()
      envMap.dispose()
      pmrem.dispose()
      renderer.dispose()
    }
    // Built once; the spin, the theme and the size reach it through `api`
    // and the observer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (spinKey > 0) api.current?.spin()
  }, [spinKey])

  useEffect(() => {
    // The theme's colours are read from CSS, which updates in the same
    // commit; a frame later they're in place.
    const id = requestAnimationFrame(() => api.current?.setTheme(dark))
    return () => cancelAnimationFrame(id)
  }, [dark])

  if (failed) return <>{fallback}</>

  const wellStyle = well
    ? { left: `${well.left}%`, top: `${well.top}%`, width: `${well.width}%`, height: `${well.height}%` }
    : undefined
  return (
    <div ref={hostRef} className="plate3d">
      {wellStyle && photo && (
        <button
          key={photo}
          type="button"
          className="plate3d__photo"
          style={wellStyle}
          onClick={onOpenPhoto}
          aria-label="הצגת התמונה של הארוחה בגדול"
        >
          <img src={photo} alt="" decoding="async" referrerPolicy="no-referrer" />
        </button>
      )}
      {wellStyle && loading && <div className="plate3d__waiting" style={wellStyle} />}
    </div>
  )
}
