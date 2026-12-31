/**
 * The roulette's plate of food, put together on the phone from one cut-out
 * picture per food: the protein on half the plate, the carb and the vegetable
 * on a quarter each (see engine/plateLayout.ts).
 *
 * It used to be one AI picture per combination. There are hundreds of those,
 * each took seconds to minutes to make and the free services have a daily
 * limit, while the foods themselves are few: the starter library's 28 come
 * with the app (public/plate-foods/, made by scripts/cut-plate-foods.py). A
 * food the household added has its picture made online once, shared with
 * everyone who has a food of that name, and is kept on this phone.
 */
import { db, getMeta, setMeta } from '../db/db'
import { comboShareText } from '../engine/comboKey'
import {
  bundledFoodFile,
  fitPiece,
  foodKind,
  loosePatches,
  outsideSpot,
  plateSpots,
  spotCentre,
  spotReach,
} from '../engine/plateLayout'
import type { FoodSpot } from '../engine/plateLayout'
import { quickMealPicture } from '../sync/ai'
import type { PlateFood } from '../engine/comboPhoto'
import type { ComponentType } from '../types'

export type { PlateFood }

type Picture = HTMLImageElement | HTMLCanvasElement

const SIZE = 640
const FOOD_PHOTO_PREFIX = 'foodPhoto:'

/** Pictures already loaded in this visit, by food name. */
const loaded = new Map<string, Picture>()

async function loadImage(src: string): Promise<HTMLImageElement> {
  const img = new Image()
  img.src = src
  await img.decode()
  return img
}

/**
 * Cuts a food made online out of the bright blue background it was asked for
 * on, and crops it to the food. The cut goes by how far blue stands above
 * red, as a share of the brightness: the background and its shadows have next
 * to no red, while no food is short of red but not of blue. (Blue against
 * red and green together left the shadows behind as a teal rim: there, blue
 * barely stands above green.) Null when there is no blue background, or
 * nothing on it.
 */
function cutOut(img: HTMLImageElement): HTMLCanvasElement | null {
  const size = 512
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(img, 0, 0, size, size)
  const image = ctx.getImageData(0, 0, size, size)
  const px = image.data
  const blueness = (i: number) => (px[i * 4 + 2] - px[i * 4]) / Math.max(24, px[i * 4], px[i * 4 + 1], px[i * 4 + 2])

  const ring: number[] = []
  for (let i = 0; i < size; i++) ring.push(blueness(i), blueness((size - 1) * size + i), blueness(i * size), blueness(i * size + size - 1))
  ring.sort((a, b) => a - b)
  const background = ring[ring.length >> 1]
  // A close-up with food to the edges, or a background that isn't blue.
  if (background < 0.4 || ring[Math.floor(ring.length * 0.1)] < background * 0.5) return null

  const share = new Float32Array(size * size)
  const raw = new Float32Array(size * size)
  for (let i = 0; i < raw.length; i++) {
    share[i] = blueness(i) / background
    raw[i] = Math.min(1, Math.max(0, (0.55 - share[i]) / 0.25))
  }
  let left = size
  let top = size
  let right = -1
  let bottom = -1
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      // In by a pixel (the least of the neighbours), then softened by
      // averaging with the point itself.
      let least = 1
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const yy = y + oy
          const xx = x + ox
          least = Math.min(least, xx < 0 || yy < 0 || xx >= size || yy >= size ? 0 : raw[yy * size + xx])
        }
      }
      const a = least * 0.75 + raw[i] * 0.25 * (least > 0 ? 1 : 0)
      const k = i * 4
      // What blue light the background still throws on the rim is taken off.
      if (share[i] > 0.1) {
        px[k + 1] = Math.min(px[k + 1], px[k] * 1.1)
        px[k + 2] = Math.min(px[k + 2], px[k])
      }
      px[k + 3] = Math.round(a * 255)
      if (a > 0.5) {
        left = Math.min(left, x)
        right = Math.max(right, x)
        top = Math.min(top, y)
        bottom = Math.max(bottom, y)
      }
    }
  }
  if (right - left < size / 8 || bottom - top < size / 8) return null
  ctx.putImageData(image, 0, 0)
  const cropped = document.createElement('canvas')
  cropped.width = right - left + 1
  cropped.height = bottom - top + 1
  cropped.getContext('2d')!.drawImage(canvas, -left, -top)
  return cropped
}

/** A food's picture if it can be had without waiting: from the app itself, or kept from before. */
async function foodAtHand(food: PlateFood): Promise<Picture | null> {
  const name = comboShareText(food.name)
  const ready = loaded.get(name)
  if (ready) return ready
  try {
    const file = bundledFoodFile(name)
    const kept = file ? null : await getMeta<string | null>(FOOD_PHOTO_PREFIX + name, null)
    const picture = file
      ? await loadImage(import.meta.env.BASE_URL + file)
      : kept
        ? cutOut(await loadImage(kept))
        : null
    if (picture) loaded.set(name, picture)
    return picture
  } catch {
    return null
  }
}

/** Foods being made online now, by name: the roulette and the week may want the same one together. */
const onTheWay = new Map<string, Promise<Picture | null>>()

function foodFromOnline(food: PlateFood): Promise<Picture | null> {
  const name = comboShareText(food.name)
  const already = onTheWay.get(name)
  if (already) return already
  const asked = makeFoodOnline(name).finally(() => onTheWay.delete(name))
  onTheWay.set(name, asked)
  return asked
}

/** A picture made online for a food that has none, kept for next time. */
async function makeFoodOnline(name: string): Promise<Picture | null> {
  if (bundledFoodFile(name)) return null
  try {
    let url = await quickMealPicture(name)
    if (!url) {
      // One more try a little later, for a service that's down for a moment.
      await new Promise((r) => setTimeout(r, 5_000))
      url = await quickMealPicture(name)
    }
    if (!url) return null
    const picture = cutOut(await loadImage(url))
    if (!picture) return null
    loaded.set(name, picture)
    await setMeta(FOOD_PHOTO_PREFIX + name, url)
    return picture
  } catch {
    return null
  }
}

/**
 * A soft food in the shape of its section. The cut-outs are round, so each is
 * stretched outward from its middle, by direction, until its own rough edge
 * lies on the section's edge: nothing is sliced, and no straight cut runs
 * through the rice.
 */
function shapeSoft(picture: Picture, spot: FoodSpot): HTMLCanvasElement {
  const source = document.createElement('canvas')
  const sw = (source.width = picture.width)
  const sh = (source.height = picture.height)
  const sctx = source.getContext('2d', { willReadFrequently: true })!
  sctx.drawImage(picture, 0, 0)
  const from = sctx.getImageData(0, 0, sw, sh).data

  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIZE
  const ctx = canvas.getContext('2d')!
  const out = ctx.createImageData(SIZE, SIZE)
  const steps = 360
  const reach = spotReach(spot, steps)
  const furthest = Math.max(...reach)
  const c = spotCentre(spot)
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dx = (x + 0.5) / SIZE - 0.5 - c.x
      const dy = (y + 0.5) / SIZE - 0.5 - c.y
      const d = Math.hypot(dx, dy)
      if (d > furthest || d === 0) continue
      const turn = ((Math.atan2(dy, dx) / (Math.PI * 2) + 1) % 1) * steps
      const i0 = Math.floor(turn) % steps
      const edge = reach[i0] + (reach[(i0 + 1) % steps] - reach[i0]) * (turn - Math.floor(turn))
      const share = d / edge
      if (share >= 1) continue
      // Where that is on the round picture, blended from its four pixels
      // (weighted by how solid they are, so no dark rim comes in).
      const sx = (0.5 + (dx / d) * share * 0.5) * (sw - 1)
      const sy = (0.5 + (dy / d) * share * 0.5) * (sh - 1)
      const x0 = Math.min(sw - 2, Math.floor(sx))
      const y0 = Math.min(sh - 2, Math.floor(sy))
      let red = 0
      let green = 0
      let blue = 0
      let alpha = 0
      for (let k = 0; k < 4; k++) {
        const ox = k & 1
        const oy = k >> 1
        const p = ((y0 + oy) * sw + x0 + ox) * 4
        const weight = (ox ? sx - x0 : 1 - sx + x0) * (oy ? sy - y0 : 1 - sy + y0) * from[p + 3]
        red += from[p] * weight
        green += from[p + 1] * weight
        blue += from[p + 2] * weight
        alpha += weight
      }
      if (!alpha) continue
      const o = (y * SIZE + x) * 4
      out.data[o] = red / alpha
      out.data[o + 1] = green / alpha
      out.data[o + 2] = blue / alpha
      out.data[o + 3] = alpha
    }
  }
  ctx.putImageData(out, 0, 0)
  return canvas
}

/**
 * A section filled with loose pieces at their real shape. Peas cut in half
 * along a straight line looked wrong, so the trimming goes round pieces: the
 * lit top of each is brighter than the gaps between them, so every point
 * climbs to the brightest one near it, the points that end up together are
 * one piece, and a piece stays if most of it is inside the section.
 *
 * Worked out at half size, and only the mask is: at full size it held a
 * phone up for seconds.
 */
function trimLoose(picture: Picture, spot: FoodSpot): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIZE
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  for (const p of loosePatches(spot)) {
    const scale = (p.size * SIZE) / Math.max(picture.width, picture.height)
    ctx.setTransform(1, 0, 0, 1, (0.5 + p.x) * SIZE, (0.5 + p.y) * SIZE)
    ctx.rotate((p.turn * Math.PI) / 180)
    ctx.scale(scale, scale)
    ctx.drawImage(picture, -picture.width / 2, -picture.height / 2)
  }
  if (spot.to - spot.from >= 360) return canvas

  const side = SIZE / 2
  const n = side * side
  const mask = document.createElement('canvas')
  mask.width = mask.height = side
  const mctx = mask.getContext('2d', { willReadFrequently: true })!
  mctx.drawImage(canvas, 0, 0, side, side)
  const image = mctx.getImageData(0, 0, side, side)
  const px = image.data

  // Brightness, smoothed, so that a piece has one top, not one per crumb.
  // The outermost points stay 0 throughout, so no neighbour is off the grid.
  let light = new Float32Array(n)
  for (let i = 0, k = 0; i < n; i++, k += 4) light[i] = (0.3 * px[k] + 0.59 * px[k + 1] + 0.11 * px[k + 2]) * px[k + 3]
  let next = new Float32Array(n)
  for (let pass = 0; pass < 8; pass++) {
    const step = pass % 2 ? side : 1
    for (let i = side; i < n - side; i++) next[i] = light[i - step] + light[i] + light[i + step]
    const swap = light
    light = next
    next = swap
  }
  // Each point's brightest neighbour, then followed up to the top.
  const top = new Int32Array(n)
  const around = [-1, 1, -side, side, -side - 1, -side + 1, side - 1, side + 1]
  for (let i = 0; i < n; i++) {
    let best = i
    if (light[i] > 0) {
      for (let k = 0; k < 8; k++) {
        const j = i + around[k]
        if (light[j] > light[best]) best = j
      }
    }
    top[i] = best
  }
  for (let i = 0; i < n; i++) {
    let t = i
    while (top[t] !== t) {
      top[t] = top[top[t]]
      t = top[t]
    }
    top[i] = t
  }
  const inside = new Int32Array(n)
  for (let i = 0; i < n; i++) {
    if (px[i * 4 + 3] < 128) continue
    const out = outsideSpot(spot, ((i % side) + 0.5) / side - 0.5, (Math.floor(i / side) + 0.5) / side - 0.5)
    inside[top[i]] += out < 0 ? 1 : -1
  }
  for (let i = 0; i < n; i++) px[i * 4 + 3] = inside[top[i]] > 0 ? 255 : 0
  mctx.putImageData(image, 0, 0)
  // Enlarged, the mask's edge comes out soft, so the trim isn't jagged.
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalCompositeOperation = 'destination-in'
  ctx.drawImage(mask, 0, 0, SIZE, SIZE)
  return canvas
}

/** Lets the phone draw a few frames: the plate is spinning while its food is put together. */
const breathe = () => new Promise((r) => setTimeout(r, 40))

/** Draws the foods onto one see-through picture; null when there's nothing to draw. */
async function compose(foods: PlateFood[], pictures: (Picture | null)[]): Promise<HTMLCanvasElement | null> {
  const byType = new Map<ComponentType, { name: string; picture: Picture }>()
  foods.forEach((f, i) => {
    const picture = pictures[i]
    if (picture) byType.set(f.type, { name: f.name, picture })
  })
  if (byType.size === 0) return null
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIZE
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  // A soft shadow round each food, away from the light at the top left, so
  // it sits on the plate and stands apart from its neighbours.
  ctx.shadowColor = 'rgba(35, 20, 8, 0.5)'
  ctx.shadowBlur = SIZE * 0.018
  ctx.shadowOffsetX = SIZE * 0.005
  ctx.shadowOffsetY = SIZE * 0.008
  for (const spot of plateSpots([...byType.keys()])) {
    await breathe()
    const { name, picture } = byType.get(spot.type)!
    const how = foodKind(name, picture.width, picture.height)
    if (how.kind === 'piece') {
      const { w, h } = fitPiece(picture.width, picture.height, how.stretch, spot)
      const c = spotCentre(spot)
      ctx.drawImage(picture, (0.5 + c.x - w / 2) * SIZE, (0.5 + c.y - h / 2) * SIZE, w * SIZE, h * SIZE)
    } else {
      ctx.drawImage(how.kind === 'soft' ? shapeSoft(picture, spot) : trimLoose(picture, spot), 0, 0)
    }
  }
  await breathe()
  return canvas
}

/**
 * Puts the foods together, see-through round them, and hands them to `show`:
 * at once with every food at hand, and again (with `done`) when a food that
 * had to be made online arrives, or turns out not to be coming. `names` are
 * the foods that are on it.
 */
export async function drawPlateFoods(
  foods: PlateFood[],
  show: (food: HTMLCanvasElement | null, done: boolean, names: string[]) => void,
): Promise<void> {
  const on = (pictures: (Picture | null)[]) => foods.filter((_, i) => pictures[i]).map((f) => f.name)
  const pictures = await Promise.all(foods.map(foodAtHand))
  const missing = pictures.some((p, i) => !p && !bundledFoodFile(foods[i].name))
  show(await compose(foods, pictures), !missing, on(pictures))
  if (!missing) return
  const all = await Promise.all(pictures.map((p, i) => p ?? foodFromOnline(foods[i])))
  show(await compose(foods, all), true, on(all))
}

/** The same as a picture's address, for the roulette's 3D plate. */
export const buildPlate = (foods: PlateFood[], show: (url: string | null, done: boolean) => void): Promise<void> =>
  drawPlateFoods(foods, (food, done) => show(food && food.toDataURL('image/png'), done))

/** Removes the pictures of whole plates this phone kept before plates were built from foods (up to 4 MB). */
export async function clearOldComboPhotos(): Promise<void> {
  try {
    await db.meta.where('key').startsWith('comboPhoto').delete()
  } catch {
    // Only wasted space; tried again on the next visit.
  }
}
