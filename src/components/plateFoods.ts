/**
 * The roulette's plate of food, put together on the phone from one cut-out
 * picture per food: the carb as a bed, the vegetable and the protein on it
 * (see engine/plateLayout.ts for what goes where).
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
import { bundledFoodFile, fitFood, plateSpots } from '../engine/plateLayout'
import { quickMealPicture } from '../sync/ai'
import type { ComponentType } from '../types'

export interface PlateFood {
  type: ComponentType
  name: string
  ingredients: string[]
}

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

/** A picture made online for a food that has none, kept for next time. */
async function foodFromOnline(food: PlateFood): Promise<Picture | null> {
  const name = comboShareText(food.name)
  if (bundledFoodFile(name)) return null
  try {
    let url = await quickMealPicture(name, food.ingredients)
    if (!url) {
      // One more try a little later, for a service that's down for a moment.
      await new Promise((r) => setTimeout(r, 5_000))
      url = await quickMealPicture(name, food.ingredients)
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

/** Draws the foods onto one see-through picture; null when there's nothing to draw. */
function compose(foods: PlateFood[], pictures: (Picture | null)[]): string | null {
  const byType = new Map<ComponentType, Picture>()
  foods.forEach((f, i) => {
    const picture = pictures[i]
    if (picture) byType.set(f.type, picture)
  })
  if (byType.size === 0) return null
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIZE
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  for (const spot of plateSpots([...byType.keys()])) {
    const picture = byType.get(spot.type)!
    const { w, h } = fitFood(picture.width, picture.height, spot.size * SIZE)
    // A soft shadow under each food, away from the light at the top left, so
    // it sits on what's below it. Neutral and brown, whatever the plate.
    ctx.shadowColor = 'rgba(35, 20, 8, 0.5)'
    ctx.shadowBlur = SIZE * 0.022
    ctx.shadowOffsetX = SIZE * 0.007
    ctx.shadowOffsetY = SIZE * 0.011
    ctx.drawImage(picture, spot.x * SIZE - w / 2, spot.y * SIZE - h / 2, w, h)
  }
  return canvas.toDataURL('image/png')
}

/**
 * Builds the plate's picture and hands it to `show`: at once with every food
 * at hand, and again (with `done`) when a food that had to be made online
 * arrives, or turns out not to be coming.
 */
export async function buildPlate(foods: PlateFood[], show: (url: string | null, done: boolean) => void): Promise<void> {
  const pictures = await Promise.all(foods.map(foodAtHand))
  const missing = pictures.some((p, i) => !p && !bundledFoodFile(foods[i].name))
  show(compose(foods, pictures), !missing)
  if (!missing) return
  const all = await Promise.all(pictures.map((p, i) => p ?? foodFromOnline(foods[i])))
  show(compose(foods, all), true)
}

/** Removes the pictures of whole plates this phone kept before plates were built from foods (up to 4 MB). */
export async function clearOldComboPhotos(): Promise<void> {
  try {
    await db.meta.where('key').startsWith('comboPhoto').delete()
  } catch {
    // Only wasted space; tried again on the next visit.
  }
}
