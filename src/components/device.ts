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
 * The window must also have room for the side menu, so a phone on its side or
 * a window dragged narrow keeps the phone layout. And it's the screen's shape
 * (device-aspect-ratio), not the window's (orientation): half a laptop's
 * screen is often a window taller than it is wide.
 */
const DESKTOP = '(min-width: 960px) and (min-device-aspect-ratio: 1/1)'

const query = typeof matchMedia === 'function' ? matchMedia(DESKTOP) : null

export const isDesktop = () => query?.matches ?? false

/**
 * Marks <html data-device="desktop|phone">, which every desktop rule at the
 * end of theme.css hangs on. Called before the first render, so a desktop
 * never flashes the phone layout, and kept current as the window is resized.
 */
export function installDevice() {
  const mark = () => {
    document.documentElement.dataset.device = isDesktop() ? 'desktop' : 'phone'
  }
  mark()
  query?.addEventListener('change', mark)
}

const subscribe = (onChange: () => void) => {
  query?.addEventListener('change', onChange)
  return () => query?.removeEventListener('change', onChange)
}

/** For markup only one of the two has; plain restyling belongs in theme.css. */
export const useIsDesktop = () => useSyncExternalStore(subscribe, isDesktop)
