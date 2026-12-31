import { useSyncExternalStore } from 'react'

/**
 * Phone or desktop. Told by the screen, not by the user-agent string (iPads
 * call themselves Macs, and phones can ask for "desktop site"): a screen lying
 * on its side is a desktop, one standing up is a phone. A laptop that folds
 * into a tablet changes as it is turned, which is how the user wants it.
 *
 * Not by the mouse, which it used to ask about: a Windows laptop with a touch
 * screen may call touch its main pointer, and got the phone layout in a wide
 * window. So the desktop layout is used by touch as well, and nothing in it
 * may be reachable by hovering alone (device.test.ts holds theme.css to that).
 *
 * The window must also have room for the side menu: a laptop's window dragged
 * narrow gets the phone layout. A phone on its side has less room than that and
 * gets the desktop layout anyway, by request, with a slim menu and less of
 * everything (the low-window rules at the end of theme.css). And it goes by the
 * screen's shape before the window's: half a laptop's screen is often a window
 * taller than it is wide.
 */
const measure = () => {
  const { innerWidth: width, innerHeight: height, screen } = window
  // An iPhone always reports its screen standing up, so there it's the window.
  if (Math.min(screen.width, screen.height) < 600) return width > height && width >= 560
  // The window's shape counts too: one wider than it is tall fits the layout,
  // even while the screen is still reported the way it stood before a turn.
  return width >= 960 && (screen.width >= screen.height || width > height)
}

let desktop = typeof window !== 'undefined' && measure()
export const isDesktop = () => desktop

const listeners = new Set<() => void>()
const check = () => {
  const now = measure()
  if (now === desktop) return
  desktop = now
  document.documentElement.dataset.device = desktop ? 'desktop' : 'phone'
  listeners.forEach((fn) => fn())
}

/**
 * When to look again after the window or the screen changed. Not a media
 * query with a listener: on the user's folding laptop, held as a tablet,
 * turning it upright and back left the phone layout up. The window's new size
 * and the screen's new shape arrive separately, and nothing is sure to say so
 * once the second one is in.
 */
const LOOK_AGAIN_MS = [100, 400, 1000, 2000]
let timers: number[] = []
const turned = () => {
  check()
  timers.forEach((t) => window.clearTimeout(t))
  timers = LOOK_AGAIN_MS.map((ms) => window.setTimeout(check, ms))
}

/**
 * Marks <html data-device="desktop|phone">, which every desktop rule at the
 * end of theme.css hangs on. Called before the first render, so a desktop
 * never flashes the phone layout, and kept current as the window is resized
 * or the screen turned.
 */
export function installDevice() {
  document.documentElement.dataset.device = desktop ? 'desktop' : 'phone'
  window.addEventListener('resize', turned)
  window.addEventListener('orientationchange', turned)
  window.screen.orientation?.addEventListener?.('change', turned)
  // The app used to be held upright by its manifest, and a phone that has it
  // installed may take days to notice the new one. This lets it turn at once.
  // Outside an installed app it's refused, and there it isn't needed.
  const orientation = window.screen.orientation as { lock?: (to: string) => Promise<void> } | undefined
  try {
    if (matchMedia('(display-mode: standalone)').matches) void orientation?.lock?.('any').catch(() => {})
  } catch {
    // Not in this browser.
  }
}

const subscribe = (onChange: () => void) => {
  listeners.add(onChange)
  return () => {
    listeners.delete(onChange)
  }
}

/** For markup only one of the two has; plain restyling belongs in theme.css. */
export const useIsDesktop = () => useSyncExternalStore(subscribe, isDesktop)
