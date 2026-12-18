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
 * The 3D food: a mound in the middle of the plate, with the meal's picture
 * on it. Its edge runs out under the slope up to the rim, so it ends where
 * food would meet the plate instead of in a cut circle.
 */
const FOOD_R = 0.8
/** How high the mound rises in the middle, above the well. */
const FOOD_HEIGHT = 0.12
/** How much the picture's light and dark parts raise and sink the surface. */
const FOOD_RELIEF = 0.05
/**
 * How far the canvas reaches past the plate's box on each side, as a share
 * of the box. The shadow falls to the right of and below the plate, and with
 * the canvas exactly the box's size it ran off the canvas edge and was cut
 * in a straight line. The plate keeps its size; only the canvas grows, and
 * its outer edge fades (theme.css) so the shadow never ends in a line.
 */
const PAD_X = 0.18
const PAD_Y = 0.12

/**
 * The food's surface: rings round the centre, each point's height given by
 * `heightAt`, mapped top-down so the picture lies on it the right way up
 * from where the camera looks.
 */
function foodGeometry(heightAt: (x: number, z: number, r: number) => number, rings = 56, segs = 144) {
  const pos: number[] = [0, heightAt(0, 0, 0), 0]
  const uv: number[] = [0.5, 0.5]
  for (let i = 1; i <= rings; i++) {
    const r = (FOOD_R * i) / rings
    for (let j = 0; j < segs; j++) {
      const a = (j / segs) * Math.PI * 2
      const x = Math.cos(a) * r
      const z = Math.sin(a) * r
      pos.push(x, heightAt(x, z, r), z)
      uv.push((x / FOOD_R + 1) / 2, (-z / FOOD_R + 1) / 2)
    }
  }
  const index: number[] = []
  for (let j = 0; j < segs; j++) index.push(0, 1 + ((j + 1) % segs), 1 + j)
  for (let i = 0; i < rings - 1; i++) {
    const a = 1 + i * segs
    const b = a + segs
    for (let j = 0; j < segs; j++) {
      const a0 = a + j
      const a1 = a + ((j + 1) % segs)
      const b0 = b + j
      const b1 = b + ((j + 1) % segs)
      index.push(a0, a1, b0, a1, b1, b0)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return geometry
}

/**
 * Cuts the food out of its picture and reads its shape. The pictures are
 * asked for as food heaped in the middle of a plain background (see
 * generate-dish-image), so the background's colour, read off the border,
 * is made see-through: the food then sits straight on the 3D plate. The
 * edge also fades out round the rim, for a picture whose background isn't
 * plain after all.
 *
 * Returns the cut-out as a canvas for the texture, and a lookup of how
 * high the food is at a point: zero off the food, and on it brighter
 * parts higher (in a food photo the lit tops of things are brighter than
 * the gaps between them). Not true depth, but enough relief for the light
 * to catch a schnitzel, a heap of rice or a pile of salad.
 */
function cutOutFood(img: HTMLImageElement) {
  const size = 512
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(img, 0, 0, size, size)
  const image = ctx.getImageData(0, 0, size, size)
  const px = image.data

  // The background: the average of the outermost ring of pixels.
  let br = 0
  let bg = 0
  let bb = 0
  let n = 0
  for (let i = 0; i < size; i += 4) {
    for (const [x, y] of [[i, 0], [i, size - 1], [0, i], [size - 1, i]]) {
      const k = (y * size + x) * 4
      br += px[k]
      bg += px[k + 1]
      bb += px[k + 2]
      n++
    }
  }
  br /= n
  bg /= n
  bb /= n

  // Pictures are asked for on a bright blue background (a "blue screen"):
  // white rice or mashed potato on white can't be told from the background,
  // and the soft shadows round the food stayed behind as a white rim. On a
  // coloured background the cut goes by colour, not brightness, so shadows
  // (darker blue) go with it and white food stays. Pictures made before
  // that, on white, are still cut by brightness.
  // Whether there is a background at all: the picture services now and
  // then ignore the brief and send a close-up, food to the very edges. The
  // ring's "background colour" is then just an average of food, and cutting
  // by it left scattered crumbs on the plate. A plain background barely
  // varies round the ring; such a picture is laid on the plate whole,
  // cropped to a round portion, instead.
  let spread = 0
  for (let i = 0; i < size; i += 4) {
    for (const [x, y] of [[i, 0], [i, size - 1], [0, i], [size - 1, i]]) {
      const k = (y * size + x) * 4
      spread += Math.sqrt((px[k] - br) ** 2 + (px[k + 1] - bg) ** 2 + (px[k + 2] - bb) ** 2) / 441
    }
  }
  // Measured: plain backgrounds 0.01-0.09 (light falling unevenly on the
  // blue), close-ups 0.19 and up.
  const plain = spread / n < 0.14
  const keyed = plain && Math.max(br, bg, bb) - Math.min(br, bg, bb) > 60
  // The background's own channel (blue), and how far it stands above the
  // other two there. A point is background as far as its blue stands above
  // its red and green by as much: that holds in the background's shadows
  // too (darker, but just as blue), which a cut by colour proportion kept,
  // tinted teal, as a patch beside the food.
  const keyChannel = bb >= br && bb >= bg ? 2 : bg >= br ? 1 : 0
  const bgRgb = [br, bg, bb]
  const bgExcess = Math.max(1, bgRgb[keyChannel] - Math.max(bgRgb[(keyChannel + 1) % 3], bgRgb[(keyChannel + 2) % 3]))

  const smooth = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)
  }
  const alpha = new Float32Array(size * size)
  const lum = new Float32Array(size * size)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      const k = i * 4
      let distance: number
      if (!plain) {
        distance = 1
      } else if (keyed) {
        const others = Math.max(px[k + ((keyChannel + 1) % 3)], px[k + ((keyChannel + 2) % 3)])
        // 0 on the background, below 0 on food (no food is that blue).
        distance = 1 - (px[k + keyChannel] - others) / bgExcess
        // Blue held down to the other two, so no blue fringe from the
        // background is left on the food's edges.
        px[k + keyChannel] = Math.min(px[k + keyChannel], others)
      } else {
        const dr = px[k] - br
        const dg = px[k + 1] - bg
        const db = px[k + 2] - bb
        distance = Math.sqrt(dr * dr + dg * dg + db * db) / 441
      }
      const dx = x / (size - 1) - 0.5
      const dy = y / (size - 1) - 0.5
      // A whole picture (no background) is cut to a round portion a little
      // inside the frame, with a soft edge.
      const edge = plain
        ? 1 - smooth(0.4, 0.5, Math.sqrt(dx * dx + dy * dy))
        : 1 - smooth(0.36, 0.42, Math.sqrt(dx * dx + dy * dy))
      alpha[i] = (keyed ? smooth(0.45, 0.8, distance) : smooth(0.07, 0.17, distance)) * edge
      lum[i] = (0.3 * px[k] + 0.59 * px[k + 1] + 0.11 * px[k + 2]) / 255
    }
  }

  // Specks and holes left by the cut, smoothed away: each point's alpha
  // averaged with its neighbours'.
  const soft = new Float32Array(alpha.length)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sum = 0
      let count = 0
      for (let oy = -2; oy <= 2; oy++) {
        for (let ox = -2; ox <= 2; ox++) {
          const xx = x + ox * 2
          const yy = y + oy * 2
          if (xx < 0 || yy < 0 || xx >= size || yy >= size) continue
          sum += alpha[yy * size + xx]
          count++
        }
      }
      soft[y * size + x] = sum / count
    }
  }
  let foodLum = 0
  let foodArea = 0
  for (let i = 0; i < soft.length; i++) {
    const a = smooth(0.25, 0.6, soft[i])
    soft[i] = a
    px[i * 4 + 3] = Math.round(a * 255)
    foodLum += lum[i] * a
    foodArea += a
  }
  ctx.putImageData(image, 0, 0)
  const mean = foodArea ? foodLum / foodArea : 0.5

  // u, v as on the texture: v = 1 is the picture's top row. Averaged over
  // a few pixels, so the surface follows shapes, not grains of rice.
  const sample = (u: number, v: number) => {
    const cx = Math.round(u * (size - 1))
    const cy = Math.round((1 - v) * (size - 1))
    let a = 0
    let l = 0
    let count = 0
    for (let oy = -6; oy <= 6; oy += 3) {
      for (let ox = -6; ox <= 6; ox += 3) {
        const xx = Math.min(size - 1, Math.max(0, cx + ox))
        const yy = Math.min(size - 1, Math.max(0, cy + oy))
        const i = yy * size + xx
        a += soft[i]
        l += lum[i]
        count++
      }
    }
    return { alpha: a / count, relief: l / count - mean }
  }
  return { canvas, sample }
}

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
  /**
   * Tapping the meal's picture: shows it full size. Gets the food cut out of
   * its blue background (a PNG), when the 3D plate made one.
   */
  onOpenPhoto?: (cutOut?: string) => void
}

export default function Plate3D({ spinKey, spinMs, photo, loading, dark, fallback, onOpenPhoto }: Plate3DProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  /** The food cut out of the current picture, for the full-size view. */
  const cutOutRef = useRef<string | null>(null)
  const [failed, setFailed] = useState(false)
  // Where the well lands on screen, as percentages of the plate box.
  const [well, setWell] = useState<{ left: number; top: number; width: number; height: number } | null>(null)
  const api = useRef<{
    spin: () => void
    setTheme: (dark: boolean) => void
    setFood: (url: string | null) => void
  } | null>(null)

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

    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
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

    /**
     * The meal as a 3D mound on the plate (see foodGeometry and heightMap),
     * a child of the plate so it turns with it. It settles onto the plate
     * when it arrives. `foodToken` drops a picture that finishes loading
     * after a newer one was asked for.
     */
    let food: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | null = null
    let foodToken = 0
    let foodStart = -1
    const removeFood = () => {
      cutOutRef.current = null
      if (!food) return
      plate.remove(food)
      food.geometry.dispose()
      food.material.map?.dispose()
      food.material.dispose()
      food = null
    }
    const setFood = async (url: string | null) => {
      const token = ++foodToken
      if (!url) {
        removeFood()
        requestDraw()
        return
      }
      const img = new Image()
      img.src = url
      try {
        await img.decode()
      } catch {
        return
      }
      if (token !== foodToken) return
      const { canvas, sample } = cutOutFood(img)
      cutOutRef.current = canvas.toDataURL('image/png')
      // Off the food the surface lies flat on the plate (and can't be seen);
      // on it, it rises toward the middle like a served heap, with the
      // picture's relief on top.
      const geometry = foodGeometry((x, z, r) => {
        const t = r / FOOD_R
        const dome = Math.pow(Math.max(0, 1 - t * t), 0.9)
        const { alpha, relief } = sample((x / FOOD_R + 1) / 2, (-z / FOOD_R + 1) / 2)
        const height = FOOD_HEIGHT * (0.35 + 0.65 * dome) + relief * FOOD_RELIEF
        return WELL_Y + 0.004 + Math.max(0, height) * Math.pow(alpha, 0.7)
      })
      const map = new THREE.CanvasTexture(canvas)
      map.colorSpace = THREE.SRGBColorSpace
      map.anisotropy = 4
      map.needsUpdate = true
      // Lit like the plate, plus a little of its own colour, so the food
      // keeps the photo's brightness instead of going dull under the
      // tone mapping.
      const foodMaterial = new THREE.MeshStandardMaterial({
        map,
        roughness: 0.62,
        emissive: 0xffffff,
        emissiveMap: map,
        emissiveIntensity: 0.28,
        transparent: true,
        alphaTest: 0.02,
      })
      removeFood()
      food = new THREE.Mesh(geometry, foodMaterial)
      plate.add(food)
      foodStart = reduceMotion ? -1 : performance.now()
      requestDraw()
    }

    // Draws on demand: one frame for a still change, a loop while something moves.
    let frame = 0
    let spinStart = -1
    let baseTurn = 0
    const draw = () => {
      frame = 0
      if (food && foodStart >= 0) {
        // Settles onto the plate: drops in from a little above, slightly
        // small, over half a second.
        const t = Math.min(1, (performance.now() - foodStart) / 500)
        const e = 1 - Math.pow(1 - t, 3)
        food.position.y = (1 - e) * 0.12
        food.scale.setScalar(0.85 + 0.15 * e)
        if (t >= 1) foodStart = -1
        else frame = requestAnimationFrame(draw)
      }
      if (spinStart >= 0) {
        const t = Math.min(1, (performance.now() - spinStart) / spinMs)
        plate.rotation.y = baseTurn - spinEase(t) * Math.PI * 6
        lift.position.y = liftCurve(t) * 0.07
        if (t >= 1) {
          spinStart = -1
          baseTurn = plate.rotation.y % (Math.PI * 2)
        } else if (!frame) {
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

    api.current = {
      spin: () => {
        if (reduceMotion) return
        spinStart = performance.now()
        requestDraw()
      },
      setTheme,
      setFood: (url) => void setFood(url),
    }

    setTheme(dark)
    const observer = new ResizeObserver(fit)
    observer.observe(host)
    fit()

    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      api.current = null
      foodToken++
      removeFood()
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

  // A picture the app holds itself (a data URL, as Cloudflare's are) becomes
  // 3D food on the plate. One from another site (Pollinations, the backup)
  // can't be drawn by WebGL, which may not read another site's images, so
  // it's laid flat over the plate instead.
  const photo3d = !!photo && photo.startsWith('data:')
  useEffect(() => {
    api.current?.setFood(photo3d ? photo : null)
  }, [photo, photo3d])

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
      {wellStyle && photo && photo3d && (
        // Over the 3D food, invisible: tapping it opens the picture full size.
        <button
          type="button"
          className="plate3d__hit"
          style={wellStyle}
          onClick={() => onOpenPhoto?.(cutOutRef.current ?? undefined)}
          aria-label="הצגת התמונה של הארוחה בגדול"
        />
      )}
      {wellStyle && photo && !photo3d && (
        <button
          key={photo}
          type="button"
          className="plate3d__photo"
          style={wellStyle}
          onClick={() => onOpenPhoto?.()}
          aria-label="הצגת התמונה של הארוחה בגדול"
        >
          <img src={photo} alt="" decoding="async" referrerPolicy="no-referrer" />
        </button>
      )}
      {wellStyle && loading && <div className="plate3d__waiting" style={wellStyle} />}
    </div>
  )
}
