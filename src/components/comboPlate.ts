/**
 * Draws a roulette meal as a dish photo: its foods (plateFoods.ts, as on the
 * roulette) on a round cream plate seen from above, on a plain warm background.
 */
import { useSyncExternalStore } from 'react'
import { keepComboPhoto, readComboPhoto } from '../db/comboPhotos'
import { COMBO_PHOTO, PLATE_BACKDROP, PLATE_RADIUS } from '../engine/comboPhoto'
import type { PlateFood } from '../engine/comboPhoto'
import { PLATE_ROOM } from '../engine/plateLayout'
import { makeRng } from '../engine/rng'
import { comboPhotoStore } from '../services/comboPhotos'
import type { DrawnCombo } from '../services/comboPhotos'
import { drawPlateFoods } from './plateFoods'

/** How far the food reaches, as a share of the plate's radius: the rim shows all round it. */
const FOOD_REACH = 0.77

/** The empty plate on its background, one per theme: every meal is laid on the same one. */
const emptyPlates = new Map<string, HTMLCanvasElement>()

function emptyPlate(theme: 'light' | 'dark'): HTMLCanvasElement {
  const ready = emptyPlates.get(theme)
  if (ready) return ready
  const { width, height } = COMBO_PHOTO
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  const x = width / 2
  const y = height / 2
  const r = height * PLATE_RADIUS
  const disc = (radius: number) => {
    ctx.beginPath()
    ctx.arc(x, y, radius, 0, Math.PI * 2)
  }
  ctx.fillStyle = PLATE_BACKDROP[theme]
  ctx.fillRect(0, 0, width, height)

  // The shadow, away from the light at the top left, and the thin brown rim
  // the glaze stops short of.
  ctx.save()
  ctx.shadowColor = theme === 'dark' ? 'rgba(0, 0, 0, 0.6)' : 'rgba(70, 45, 20, 0.42)'
  ctx.shadowBlur = r * 0.1
  ctx.shadowOffsetX = r * 0.025
  ctx.shadowOffsetY = r * 0.045
  ctx.fillStyle = '#8f6d4b'
  disc(r)
  ctx.fill()
  ctx.restore()

  // The glaze: a flat well, a slight dip where it rises, and the broad rim.
  const glaze = ctx.createRadialGradient(x, y, 0, x, y, r * 0.98)
  glaze.addColorStop(0, '#f7f1e6')
  glaze.addColorStop(0.64, '#f5eee2')
  glaze.addColorStop(0.7, '#e4dac9')
  glaze.addColorStop(0.76, '#f3ebde')
  glaze.addColorStop(0.95, '#f8f3e9')
  glaze.addColorStop(1, '#e6dac6')
  ctx.fillStyle = glaze
  disc(r * 0.98)
  ctx.fill()

  // The speckles, the same on every plate.
  const random = makeRng(11).next
  ctx.fillStyle = '#6b5540'
  for (let i = 0; i < 330; i++) {
    const turn = random() * Math.PI * 2
    const from = Math.sqrt(random()) * r * 0.96
    const size = r * (0.0022 + random() * random() * 0.006)
    ctx.globalAlpha = 0.2 + random() * 0.45
    ctx.beginPath()
    ctx.arc(x + Math.cos(turn) * from, y + Math.sin(turn) * from, size, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.globalAlpha = 1

  // The far side in soft shade.
  const shade = ctx.createLinearGradient(x - r * 0.7, y - r * 0.7, x + r * 0.7, y + r * 0.7)
  shade.addColorStop(0, 'rgba(255, 255, 255, 0.22)')
  shade.addColorStop(0.45, 'rgba(255, 255, 255, 0)')
  shade.addColorStop(1, 'rgba(80, 52, 25, 0.14)')
  ctx.fillStyle = shade
  disc(r * 0.98)
  ctx.fill()
  emptyPlates.set(theme, canvas)
  return canvas
}

/** JPEG, as every browser can write it and nothing here is see-through. */
const toBlob = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('no picture'))), 'image/jpeg', 0.9),
  )

function serve(food: HTMLCanvasElement, theme: 'light' | 'dark'): Promise<Blob> {
  const { width, height } = COMBO_PHOTO
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(emptyPlate(theme), 0, 0)
  const side = (height * PLATE_RADIUS * FOOD_REACH) / PLATE_ROOM
  ctx.drawImage(food, (width - side) / 2, (height - side) / 2, side, side)
  return toBlob(canvas)
}

/**
 * The picture as an address that holds it whole. A blob: address is fetched even
 * by a page that has just shown it, so every card opened with a frame or two of
 * bare background.
 */
const dataUrl = (picture: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(picture)
  })

/** The decoded pictures are held on to, so a browser doesn't drop one and show an empty card while it decodes it again. */
const held = new Map<string, HTMLImageElement>()

const store = comboPhotoStore<Blob>({
  read: readComboPhoto,
  keep: (key, drawn) => keepComboPhoto({ key, light: drawn.light, dark: drawn.dark, foods: drawn.foods }),
  draw: async (foods, show) => {
    const serving: Promise<void>[] = []
    let last: Promise<void> = Promise.resolve()
    await drawPlateFoods(foods, (food, done, names) => {
      last = last.then(async () => {
        const drawn: DrawnCombo<Blob> | null = food && {
          light: await serve(food, 'light'),
          dark: await serve(food, 'dark'),
          foods: names,
        }
        show(drawn, done)
      })
      serving.push(last)
    })
    await Promise.all(serving)
  },
  open: async (picture) => {
    const url = await dataUrl(picture)
    const img = new Image()
    img.src = url
    await img.decode()
    held.set(url, img)
    return url
  },
  close: (url) => void held.delete(url),
})

if (typeof window !== 'undefined') window.addEventListener('online', store.retry)

/** What a screen shows of a cook: a dish's photo, or a combo's plate. */
export interface CookPicture {
  imageUrl: string | null
  /** Set for a combo's plate: the colour round it, shown alone (no icon) until the picture is in. */
  backdrop?: string
}

/** Gives the picture of a combo, and draws the screen again when one is ready. */
export function useComboPictures(dark: boolean): (foods: PlateFood[]) => CookPicture {
  useSyncExternalStore(store.subscribe, store.version)
  return (foods) => {
    const photo = store.get(foods)
    const theme = dark ? 'dark' : 'light'
    if (photo.state === 'none') return { imageUrl: null }
    return { imageUrl: photo.state === 'ready' ? photo[theme] : null, backdrop: PLATE_BACKDROP[theme] }
  }
}
