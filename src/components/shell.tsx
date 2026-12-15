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
  // Two layers at most: the one on screen, and the next one fading in over
  // it. The old one stays until the new one has fully faded in, so a change
  // is a true cross-fade. Before this the old layer was removed at once and
  // the new one faded up from the flat page colour: switching days blinked.
  // `shown` starts null so the first wallpaper fades in over the page colour.
  const [shown, setShown] = useState<string | null>(null)
  const [next, setNext] = useState<string | null>(key)

  useEffect(() => {
    // Back to the one already on screen (a quick back-and-forth): drop the
    // half-faded one instead of fading the same picture in again.
    setNext(key === shown ? null : key)
    // `shown` is left out on purpose: it changes when a fade finishes, and a
    // finished fade must not re-run this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  const layers = [shown, next].filter((k): k is string => k !== null)
  return (
    <div className="wall" aria-hidden="true">
      {layers.map((k) => (
        <WallLayer
          key={k || 'empty'}
          urls={k ? k.split('\n') : []}
          entering={k === next}
          onShown={() => {
            setShown(k)
            setNext((n) => (n === k ? null : n))
          }}
        />
      ))}
      <div className="wall__veil" />
    </div>
  )
}

const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * One wallpaper. An entering layer stays invisible until its picture is
 * actually ready (softened and decoded), then fades in. Starting the fade
 * before that made it fade in an empty layer and the photo pop in afterwards.
 */
function WallLayer({
  urls,
  entering,
  onShown,
}: {
  urls: string[]
  entering: boolean
  onShown: () => void
}) {
  // Photos have to be softened and loaded first (WallPhoto says when); the
  // empty background is ready at once.
  const [ready, setReady] = useState(urls.length === 0)

  // With reduced motion there is no fade, so no animationend to wait for.
  useEffect(() => {
    if (entering && ready && reducedMotion()) onShown()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entering, ready])

  const cls = entering ? (ready ? ' wall__layer--in' : ' wall__layer--wait') : ''
  return (
    <div
      className={`wall__layer${cls}`}
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget && entering) onShown()
      }}
    >
      {urls.length === 0 ? (
        <div className="wall__empty" />
      ) : (
        <WallPhoto urls={urls.slice(0, 6)} onReady={() => setReady(true)} />
      )}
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
 * screen is --wall-empty's beige or brown under --veil-empty, and the bar
 * takes the top of that (the base colour under the veil's first stop).
 * A photo that couldn't be read still falls back to the old estimate below.
 */
export function barColorFor(sample: Rgb | null, dark: boolean, noPhoto = false): string {
  if (noPhoto) return dark ? '#2c1e14' : '#f3ede3'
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
 * The wallpaper, blurred ahead of time: one photo, or several as a 2x3
 * mosaic (the library). The live CSS blur (40px over a screen-sized picture)
 * had to be redrawn on every frame of the fade between two wallpapers, which
 * is what made switching days, tabs and the end of a spin stutter on phones.
 * Instead the photos are drawn once into a 48px-wide canvas, softened there,
 * and shown stretched to the screen: stretching a picture that small is
 * itself a smooth blur, and it costs nothing to fade. Only the cheap colour
 * part of the look (--wall-tone) stays in CSS.
 *
 * Photos whose pixels can't be read (another site without CORS headers) keep
 * the old live blur.
 */
function WallPhoto({ urls, onReady }: { urls: string[]; onReady: () => void }) {
  const soft = useSoftenedPhoto(urls)
  // Several photos that couldn't be softened are shown as they are, as a
  // mosaic of separate pictures: nothing to wait for, so the fade may start.
  const mosaic = soft === null && urls.length > 1
  useEffect(() => {
    if (mosaic) onReady()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mosaic])
  if (soft === undefined) return null
  if (mosaic) {
    return (
      <div className="wall__mosaic">
        {urls.map((u, i) => (
          <img key={i} src={u} alt="" decoding="async" />
        ))}
      </div>
    )
  }
  // decoding="async" keeps decoding the photo off the main thread; onLoad
  // fires once it's decoded enough to draw, which is when the fade may start.
  // A photo that fails still counts as ready, so the layer isn't stuck hidden.
  return (
    <img
      className={soft ? 'wall__img wall__img--soft' : 'wall__img'}
      src={soft ?? urls[0]}
      alt=""
      decoding="async"
      onLoad={onReady}
      onError={onReady}
    />
  )
}

const softCache = new Map<string, string | null>()

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = url
  })
}

/** A tiny pre-blurred copy of the photos, null if it can't be made, undefined while it's being made. */
function useSoftenedPhoto(urls: string[]): string | null | undefined {
  const key = urls.join('\n')
  const [soft, setSoft] = useState<string | null | undefined>(() => softCache.get(key))

  useEffect(() => {
    if (softCache.has(key)) {
      setSoft(softCache.get(key))
      return
    }
    setSoft(undefined)
    let cancelled = false
    const done = (result: string | null) => {
      softCache.set(key, result)
      if (!cancelled) setSoft(result)
    }
    const list = key.split('\n')
    Promise.all(list.map(loadImage))
      .then((imgs) => {
        // One photo keeps its own shape; a mosaic is a 2x3 grid of 4:3
        // cells, like the old CSS grid, so roughly portrait.
        const w = 48
        const first = imgs[0]
        const h =
          imgs.length === 1
            ? Math.max(1, Math.round((first.naturalHeight / first.naturalWidth) * w))
            : 72
        // Two steps down, so even without canvas filters (older Safari) the
        // result is soft rather than blocky.
        const small = document.createElement('canvas')
        small.width = 16
        small.height = Math.max(1, Math.round(h / 3))
        const sctx = small.getContext('2d')!
        if (imgs.length === 1) {
          sctx.drawImage(first, 0, 0, small.width, small.height)
        } else {
          const cw = small.width / 2
          const ch = small.height / 3
          imgs.forEach((img, i) => {
            sctx.drawImage(img, (i % 2) * cw, Math.floor(i / 2) * ch, cw, ch)
          })
        }
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')!
        ctx.imageSmoothingQuality = 'high'
        if ('filter' in ctx) ctx.filter = 'blur(1.5px)'
        ctx.drawImage(small, 0, 0, w, h)
        canvas.toBlob((blob) => done(blob ? URL.createObjectURL(blob) : null), 'image/png')
      })
      // A photo that won't load, or a tainted canvas (no CORS), lands here.
      .catch(() => done(null))
    return () => {
      cancelled = true
    }
  }, [key])

  return soft
}
