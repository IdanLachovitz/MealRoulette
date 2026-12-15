/**
 * The pieces of the app's frame that a screen reaches into without owning:
 * the wallpaper behind everything, and the header's subtitle and buttons.
 *
 * The redesign puts each screen on a blurred photo of the food it is about
 * (the selected day's dish on the week, the dish the roulette landed on, the
 * library's own dishes), and colours the roulette buttons from that same
 * photo. The screen knows which photo; the app shell draws it, so it sits
 * behind the header and the nav too and can cross-fade between screens.
 *
 * Header content goes through portals rather than state: a screen renders its
 * buttons straight into a slot the shell put in the header. Passing them up
 * as React nodes in state would re-render the shell with a new node on every
 * screen render, and loop.
 */
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'

interface ShellSlots {
  /** The header's buttons area, before the theme and settings buttons. */
  actions: HTMLElement | null
  /** The line under the screen title. */
  subtitle: HTMLElement | null
  setWallpaper: (urls: string[]) => void
}

export const ShellContext = createContext<ShellSlots>({
  actions: null,
  subtitle: null,
  setWallpaper: () => {},
})

/** Buttons for this screen's header (the week's arrows, the library's "new dish"). */
export function HeaderActions({ children }: { children: ReactNode }) {
  const { actions } = useContext(ShellContext)
  return actions ? createPortal(children, actions) : null
}

/** The small line under this screen's title. */
export function HeaderSubtitle({ children }: { children: ReactNode }) {
  const { subtitle } = useContext(ShellContext)
  return subtitle ? createPortal(children, subtitle) : null
}

/**
 * Puts these photos behind the app while the calling screen is showing: one
 * fills the screen, more than one become a mosaic. An empty list falls back
 * to a soft gradient. Nothing is cleared on the way out, so a screen with no
 * photo of its own (fridge, shopping, settings) keeps the last one, rather
 * than flashing to the plain gradient between screens. Passing null instead
 * of a list leaves the current wallpaper alone.
 */
export function useWallpaper(urls: (string | null | undefined)[] | null) {
  const { setWallpaper } = useContext(ShellContext)
  // null: this screen has nothing to say right now, so leave what's there.
  const key = urls === null ? null : urls.filter((u): u is string => !!u).join('\n')
  useEffect(() => {
    if (key === null) return
    setWallpaper(key ? key.split('\n') : [])
  }, [key, setWallpaper])
}

export function Wallpaper({ urls }: { urls: string[] }) {
  const key = urls.join('\n')
  return (
    <div className="wall" aria-hidden="true">
      {/* Keyed by the photos, so a change mounts a new layer that fades in
          over the old one instead of the picture swapping in a single frame. */}
      <div key={key || 'empty'} className="wall__layer">
        {urls.length === 0 ? (
          <div className="wall__empty" />
        ) : urls.length === 1 ? (
          <WallPhoto url={urls[0]} />
        ) : (
          <div className="wall__mosaic">
            {urls.slice(0, 6).map((u, i) => (
              <img key={i} src={u} alt="" />
            ))}
          </div>
        )}
      </div>
      <div className="wall__veil" />
    </div>
  )
}

/**
 * The wallpaper photo's average colour, for the phone's status bar to match
 * (see barColorFor). The roulette buttons used to take it too; they're a fixed
 * beige or brown now, by request.
 * The photo is shrunk to 8x8 pixels and averaged, which is close to what the
 * 40px blur on screen shows anyway.
 *
 * Null until the photo is read, or if it can't be: a photo from another site
 * that doesn't allow reading its pixels (no CORS header) taints the canvas,
 * and getImageData throws. Callers fall back to fixed colours.
 */
export type Rgb = [number, number, number]
const sampleCache = new Map<string, Rgb | null>()

export function useImageSample(url: string | undefined): Rgb | null {
  const [sample, setSample] = useState<Rgb | null>(() => (url ? (sampleCache.get(url) ?? null) : null))

  useEffect(() => {
    if (!url) {
      setSample(null)
      return
    }
    if (sampleCache.has(url)) {
      setSample(sampleCache.get(url) ?? null)
      return
    }
    let cancelled = false
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      let result: Rgb | null = null
      try {
        const canvas = document.createElement('canvas')
        canvas.width = 8
        canvas.height = 8
        const ctx = canvas.getContext('2d')
        if (ctx) {
          ctx.drawImage(img, 0, 0, 8, 8)
          result = average(ctx.getImageData(0, 0, 8, 8).data)
        }
      } catch {
        result = null
      }
      sampleCache.set(url, result)
      if (!cancelled) setSample(result)
    }
    img.onerror = () => {
      sampleCache.set(url, null)
      if (!cancelled) setSample(null)
    }
    img.src = url
    return () => {
      cancelled = true
    }
  }, [url])

  return sample
}

function average(px: Uint8ClampedArray): Rgb {
  let r = 0
  let g = 0
  let b = 0
  const n = px.length / 4
  for (let i = 0; i < px.length; i += 4) {
    r += px[i]
    g += px[i + 1]
    b += px[i + 2]
  }
  return [r / n, g / n, b / n]
}

/**
 * The colour at the very top of the screen, for the phone's status bar to
 * blend into: the photo as the wallpaper dims or brightens it (--wall-filter's
 * brightness), under the top of the veil (--veil's first stop). Keep these
 * numbers in step with those two in theme.css. Without a photo (`noPhoto`), the
 * screen is --wall-empty's plain beige or brown with no veil over it
 * (.wall:has(.wall__empty) hides it), so the bar takes that colour directly.
 * A photo that couldn't be read still falls back to the old estimate below.
 */
export function barColorFor(sample: Rgb | null, dark: boolean, noPhoto = false): string {
  if (noPhoto) return dark ? '#5e4331' : '#e8d8bd'
  const [veil, alpha, brightness, empty]: [Rgb, number, number, Rgb] = dark
    ? [[14, 15, 19], 0.4, 0.42, [22, 52, 62]]
    : [[240, 244, 244], 0.74, 1.08, [223, 242, 244]]
  const photo = sample ? (sample.map((c) => Math.min(255, c * brightness)) as Rgb) : empty
  const mix = photo.map((c, i) => Math.round(veil[i] * alpha + c * (1 - alpha)))
  return `#${mix.map((c) => c.toString(16).padStart(2, '0')).join('')}`
}

/**
 * A hex colour that glides to each new value over `ms` instead of jumping,
 * for the status bar: the browser repaints it from the theme-color tag on
 * every change, so stepping the tag through the colours in between is what
 * makes the bar fade along with the wallpaper. A change that comes mid-glide
 * starts from wherever the colour is now. Reduced motion jumps straight there.
 */
export function useGlidingColor(target: string, ms = 600): string {
  const [shown, setShown] = useState(target)
  const current = useRef(target)

  useEffect(() => {
    const from = hexToRgb(current.current)
    const to = hexToRgb(target)
    if (!from || !to || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      current.current = target
      setShown(target)
      return
    }
    const start = performance.now()
    let frame = 0
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / ms)
      // Ease out, like the wallpaper's own fade.
      const e = 1 - Math.pow(1 - t, 3)
      const mix = from.map((c, i) => Math.round(c + (to[i] - c) * e))
      const hex = `#${mix.map((c) => c.toString(16).padStart(2, '0')).join('')}`
      current.current = hex
      setShown(hex)
      if (t < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [target, ms])

  return shown
}

function hexToRgb(hex: string): Rgb | null {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : null
}

/**
 * One wallpaper photo, blurred ahead of time. The live CSS blur (40px over a
 * screen-sized picture) had to be redrawn on every frame of the fade between
 * two wallpapers, which is what made switching days and the end of a spin
 * stutter on phones. Instead the photo is drawn once into a 48px-wide canvas,
 * softened there, and shown stretched to the screen: stretching a picture
 * that small is itself a smooth blur, and it costs nothing to fade. Only the
 * cheap colour part of the look (--wall-tone) stays in CSS.
 *
 * A photo whose pixels can't be read (another site without CORS headers)
 * keeps the old live blur.
 */
function WallPhoto({ url }: { url: string }) {
  const soft = useSoftenedPhoto(url)
  if (soft === undefined) return null
  return soft ? (
    <img className="wall__img wall__img--soft" src={soft} alt="" />
  ) : (
    <img className="wall__img" src={url} alt="" />
  )
}

const softCache = new Map<string, string | null>()

/** A tiny pre-blurred copy of the photo, null if it can't be made, undefined while it's being made. */
function useSoftenedPhoto(url: string): string | null | undefined {
  const [soft, setSoft] = useState<string | null | undefined>(() => softCache.get(url))

  useEffect(() => {
    if (softCache.has(url)) {
      setSoft(softCache.get(url))
      return
    }
    setSoft(undefined)
    let cancelled = false
    const done = (result: string | null) => {
      softCache.set(url, result)
      if (!cancelled) setSoft(result)
    }
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      try {
        const w = 48
        const h = Math.max(1, Math.round((img.naturalHeight / img.naturalWidth) * w))
        // Two steps down, so even without canvas filters (older Safari) the
        // result is soft rather than blocky.
        const small = document.createElement('canvas')
        small.width = 16
        small.height = Math.max(1, Math.round(h / 3))
        small.getContext('2d')!.drawImage(img, 0, 0, small.width, small.height)
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')!
        ctx.imageSmoothingQuality = 'high'
        if ('filter' in ctx) ctx.filter = 'blur(1.5px)'
        ctx.drawImage(small, 0, 0, w, h)
        canvas.toBlob((blob) => done(blob ? URL.createObjectURL(blob) : null), 'image/png')
      } catch {
        // A tainted canvas (no CORS) throws here.
        done(null)
      }
    }
    img.onerror = () => done(null)
    img.src = url
    return () => {
      cancelled = true
    }
  }, [url])

  return soft
}
