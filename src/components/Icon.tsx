/**
 * The app's icons: Material Symbols Rounded, the set the redesign was drawn
 * with, loaded as a font in index.html. Each icon is a ligature, so the
 * element's text is the glyph's name and CSS turns it into the picture.
 *
 * The names here are the app's own (calendar, wheel, cart…), mapped to
 * Material's, so call sites never spell a Material name and the list of
 * glyphs index.html downloads stays in one place. A glyph that's added here
 * must also be added to that list (`icon_names`, kept sorted), or it shows up
 * as a plain word.
 *
 * Inherits color through currentColor, like text, so it works in both themes.
 */
import type { CSSProperties, HTMLAttributes } from 'react'

const GLYPHS = {
  calendar: 'calendar_today',
  wheel: 'casino',
  list: 'menu_book',
  cart: 'shopping_basket',
  sliders: 'tune',
  gear: 'settings',
  lock: 'lock',
  lockOpen: 'lock_open',
  check: 'check',
  flame: 'local_fire_department',
  refresh: 'refresh',
  info: 'info',
  warning: 'warning',
  ban: 'block',
  moon: 'dark_mode',
  sun: 'light_mode',
  'signal-off': 'signal_wifi_off',
  fridge: 'kitchen',
  grip: 'drag_indicator',
  add: 'add',
  back: 'arrow_forward',
  next: 'chevron_left',
  prev: 'chevron_right',
  people: 'group',
  clock: 'schedule',
  swap: 'swap_horiz',
  skillet: 'skillet',
  bedtime: 'bedtime',
  search: 'search',
  heart: 'favorite',
  sparkle: 'auto_awesome',
  close: 'close',
  dish: 'restaurant',
} as const

export type IconName = keyof typeof GLYPHS

export function Icon({
  name,
  size = 20,
  strokeWidth = 1.8,
  filled = false,
  style,
  className,
  ...rest
}: {
  name: IconName
  size?: number
  /** Kept from the old line icons: a heavier stroke maps to a heavier weight. */
  strokeWidth?: number
  /** The solid version of the glyph (a filled heart, a lit selected tab). */
  filled?: boolean
} & HTMLAttributes<HTMLSpanElement>) {
  const weight = strokeWidth >= 2.4 ? 500 : strokeWidth >= 2 ? 400 : 300
  const css: CSSProperties = {
    fontSize: size,
    width: size,
    height: size,
    fontVariationSettings: `'FILL' ${filled ? 1 : 0}, 'wght' ${weight}, 'GRAD' 0, 'opsz' 24`,
    ...style,
  }
  return (
    // Decorative by default; an icon given an aria-label (a status like
    // "מועדפת") is announced as an image instead.
    <span
      className={`icon${className ? ` ${className}` : ''}`}
      aria-hidden={rest['aria-label'] ? undefined : true}
      role={rest['aria-label'] ? 'img' : undefined}
      style={css}
      {...rest}
    >
      {GLYPHS[name]}
    </span>
  )
}
