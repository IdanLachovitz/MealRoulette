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
          <img className="wall__img" src={urls[0]} alt="" />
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
 * The wallpaper photo's average colour, for two things drawn to match it: the
 * roulette buttons (see tintFor) and the phone's status bar (see barColorFor).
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
 * The roulette buttons' colour: the photo's hue at a fixed lightness, pale in
 * light mode and deep in dark mode, so the dark or white icon and label on top
 * always stay readable.
 */
export function tintFor([r255, g255, b255]: Rgb, dark: boolean): string {
  const r = r255 / 255
  const g = g255 / 255
  const b = b255 / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  const l = (max + min) / 2
  let h = 0
  let s = 0
  if (d) {
    s = d / (1 - Math.abs(2 * l - 1))
    h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
    h *= 60
    if (h < 0) h += 360
  }
  // A grey photo would give a grey button; a little colour is kept even then,
  // and a loud one is calmed down.
  s = Math.min(0.7, Math.max(0.3, s * 1.4))
  return `hsl(${Math.round(h)}, ${Math.round(s * 100)}%, ${dark ? 34 : 74}%)`
}

/**
 * The colour at the very top of the screen, for the phone's status bar to
 * blend into: the photo as the wallpaper dims or brightens it (--wall-filter's
 * brightness), under the top of the veil (--veil's first stop). Keep these
 * numbers in step with those two in theme.css. Without a photo, the top of
 * --wall-empty under the same veil.
 */
export function barColorFor(sample: Rgb | null, dark: boolean): string {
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
