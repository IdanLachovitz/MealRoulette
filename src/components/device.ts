import { useSyncExternalStore } from 'react'

/**
 * Phone or desktop. Told by what the device can do, not by its user-agent
 * string (iPads call themselves Macs, and phones can ask for "desktop site"):
 * a desktop has room for a side menu and a mouse or trackpad, even if that
 * isn't its main pointer. Hence any-hover and any-pointer: a Windows laptop
 * with a touch screen may call touch its main one, and with plain hover and
 * pointer it got the phone layout in a wide window. A tablet with nothing but
 * touch, or a desktop window dragged narrow, gets the phone layout, which is
 * the one built for a thumb and a narrow column.
 *
 * So the desktop layout is used by touch as well: nothing in it may be
 * reachable by hovering alone (device.test.ts holds theme.css to that).
 */
const DESKTOP = '(min-width: 960px) and (any-hover: hover) and (any-pointer: fine)'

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
