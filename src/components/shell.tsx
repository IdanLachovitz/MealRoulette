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
import { createContext, useContext, useEffect, useState } from 'react'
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
 * The roulette buttons' colour, taken from the wallpaper photo: the photo is
 * shrunk to 8x8 pixels and averaged, and the hue of that average is kept with
 * a fixed lightness, pale in light mode and deep in dark mode, so the dark or
 * white icon and label on top always stay readable.
 *
 * Returns null until the photo is read, or if it can't be: a photo from
 * another site that doesn't allow reading its pixels (no CORS header) taints
 * the canvas, and getImageData throws. The caller falls back to a fixed tone.
 */
const tintCache = new Map<string, string | null>()

export function useImageTint(url: string | undefined, dark: boolean): string | null {
  const cacheKey = url ? `${dark ? 'd' : 'l'}|${url}` : ''
  const [tint, setTint] = useState<string | null>(() => tintCache.get(cacheKey) ?? null)

  useEffect(() => {
    if (!url) {
      setTint(null)
      return
    }
    if (tintCache.has(cacheKey)) {
      setTint(tintCache.get(cacheKey) ?? null)
      return
    }
    let cancelled = false
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      let result: string | null = null
      try {
        const canvas = document.createElement('canvas')
        canvas.width = 8
        canvas.height = 8
        const ctx = canvas.getContext('2d')
        if (ctx) {
          ctx.drawImage(img, 0, 0, 8, 8)
          result = tintFromPixels(ctx.getImageData(0, 0, 8, 8).data, dark)
        }
      } catch {
        result = null
      }
      tintCache.set(cacheKey, result)
      if (!cancelled) setTint(result)
    }
    img.onerror = () => {
      tintCache.set(cacheKey, null)
      if (!cancelled) setTint(null)
    }
    img.src = url
    return () => {
      cancelled = true
    }
  }, [url, dark, cacheKey])

  return tint
}

/** The averaged colour as an hsl() with the theme's fixed lightness. */
function tintFromPixels(px: Uint8ClampedArray, dark: boolean): string {
  let r = 0
  let g = 0
  let b = 0
  const n = px.length / 4
  for (let i = 0; i < px.length; i += 4) {
    r += px[i]
    g += px[i + 1]
    b += px[i + 2]
  }
  r /= n * 255
  g /= n * 255
  b /= n * 255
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
