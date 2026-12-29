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
  swap: 'autorenew',
  skillet: 'skillet',
  bedtime: 'bedtime',
  search: 'search',
  heart: 'favorite',
  sparkle: 'auto_awesome',
  close: 'close',
  dish: 'restaurant',
  expand: 'expand_more',
  more: 'more_horiz',
  edit: 'edit',
  bookmark: 'bookmark',
} as const

export type IconName = keyof typeof GLYPHS

/**
 * The roulette's die, drawn as a cube seen from a corner (one, two and three
 * pips on its three faces) instead of Material's flat die face, so it reads as
 * a die you throw. Shaded with currentColor at three strengths, so it follows
 * the text colour in both themes like the font icons do.
 */
function Die3D({ size, className, style, ...rest }: { size: number } & HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={`icon icon--svg${className ? ` ${className}` : ''}`}
      aria-hidden={rest['aria-label'] ? undefined : true}
      role={rest['aria-label'] ? 'img' : undefined}
      style={{ width: size, height: size, ...style }}
      {...rest}
    >
      <svg viewBox="0 0 24 24" width={size} height={size} fill="none">
        <g stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round">
          <path d="M12 2.6 20.4 7.1 12 11.6 3.6 7.1Z" fill="currentColor" fillOpacity={0.1} />
          <path d="M3.6 7.1 12 11.6V21.4L3.6 16.9Z" fill="currentColor" fillOpacity={0.24} />
          <path d="M12 11.6 20.4 7.1V16.9L12 21.4Z" fill="currentColor" fillOpacity={0.42} />
        </g>
        <g fill="currentColor">
          <ellipse cx={12} cy={7.1} rx={1.6} ry={0.95} />
          <ellipse cx={6.1} cy={11.3} rx={0.95} ry={1.2} />
          <ellipse cx={9.5} cy={17.1} rx={0.95} ry={1.2} />
          <ellipse cx={14.1} cy={13} rx={0.95} ry={1.2} />
          <ellipse cx={16.2} cy={14.3} rx={0.95} ry={1.2} />
          <ellipse cx={18.3} cy={15.6} rx={0.95} ry={1.2} />
        </g>
      </svg>
    </span>
  )
}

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
  if (name === 'wheel') return <Die3D size={size} className={className} style={style} {...rest} />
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
