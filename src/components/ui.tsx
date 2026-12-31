import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { PointerEvent as ReactPointerEvent, ReactNode, RefObject } from 'react'
import { Icon } from './Icon'
import { backStack } from './backStack'
import { isDesktop } from './device'
import { MAX_COVER_DAYS } from '../engine/coverage'
import type { TimeFilter } from '../types'

/**
 * Hands the phone's back button to this sheet or popup while it's open (see
 * backStack.ts). Registered once per mount, with the latest handler read
 * through a ref, since callers pass inline functions that change on every
 * render.
 */
export function usePhoneBack(handler: () => void) {
  const ref = useRef(handler)
  useEffect(() => {
    ref.current = handler
  }, [handler])
  useEffect(() => backStack().register(() => ref.current()), [])
}

const FOCUSABLE =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])'

/**
 * Keeps Tab inside an open window: it goes round the window's own controls
 * instead of on to the buttons hidden behind it. With several open, only the
 * top one (the last in the page) answers.
 */
export function useFocusTrap(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const dialog = ref.current
      if (e.key !== 'Tab' || !dialog) return
      const open = document.querySelectorAll('[aria-modal="true"]')
      if (open[open.length - 1] !== dialog) return
      const items = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0)
      const active = document.activeElement
      const edge = e.shiftKey ? items[0] : items[items.length - 1]
      const inside = active !== dialog && dialog.contains(active)
      if (items.length > 0 && inside && active !== edge) return
      // Forward from the window itself is already right: its first control.
      if (items.length > 0 && active === dialog && !e.shiftKey) return
      e.preventDefault()
      ;(e.shiftKey ? items[items.length - 1] : items[0])?.focus()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [ref])
}

export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className="switch"
      style={disabled ? { opacity: 0.4 } : undefined}
      onClick={() => onChange(!checked)}
    >
      <span className="switch__dot" />
    </button>
  )
}

/**
 * A small centred dialog, as opposed to Sheet's full-width bottom sheet. Used
 * where the content is a single focused result rather than a form.
 */
export function Modal({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  usePhoneBack(onClose)
  useFocusTrap(ref)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    ref.current?.focus()
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = previous
    }
  }, [onClose])

  // Portaled to document.body — rendered inline, a fixed-position modal can
  // still end up trapped inside an ancestor's stacking context (e.g.
  // .tab-panel's `will-change` for its mount animation) and paint behind
  // the topbar/nav dock instead of above them. Escaping the component tree
  // entirely is what actually guarantees it stacks above everything.
  return createPortal(
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={ref}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
      >
        <button
          className="btn btn--ghost btn--icon btn--sm modal__close"
          onClick={onClose}
          aria-label="סגירה"
        >
          ✕
        </button>
        {children}
      </div>
    </div>,
    document.body,
  )
}

/** Drag the grip down past this and the sheet closes, same as tapping the ✕. */
const SHEET_CLOSE_THRESHOLD = 90
/** How long a closing sheet takes to slide away. */
const SHEET_OUT_MS = 220

const prefersReducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

export function Sheet({
  title,
  heading,
  onClose,
  onBack,
  glass,
  children,
}: {
  title: string
  /** Shown in place of the title's text: a name that can be changed right there (SheetName). */
  heading?: ReactNode
  onClose: () => void
  /**
   * Set when this sheet is a later step of a flow (picked a dish, now
   * choosing how many days): shows a back button that returns to the
   * previous step, so a mis-tap doesn't mean closing and starting over.
   */
  onBack?: () => void
  /** See-through, for a small drawer over what it belongs to. */
  glass?: boolean
  /** A function gets the sheet's own close, for a choice that should close it with the usual slide down. */
  children: ReactNode | ((close: () => void) => ReactNode)
}) {
  const ref = useRef<HTMLDivElement>(null)

  // Callers almost always pass an inline `onClose` (e.g. `() =>
  // setEditing(null)`), so its identity changes on every render of the
  // caller — including ones triggered by a keystroke inside this sheet
  // writing to the db and re-running a live query up the tree. Keeping
  // `onClose` out of the deps (via a ref) means the mount/unmount effect
  // below — which steals focus onto the sheet — only runs once, instead of
  // on every such render and yanking focus out of whatever input the user
  // is actively typing into.
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  /**
   * Every way of closing (✕, a tap outside, a pull down, Esc, the phone's
   * back button) comes through here: the sheet slides down and fades out,
   * and only then is the caller told. It used to vanish in a single frame,
   * which was the most abrupt moment in the app, worst after a pull down,
   * where it disappeared from under the finger.
   * The styles go straight onto the elements so closing doesn't re-render
   * the sheet's contents. If the caller keeps the sheet open after all, the
   * styles are reset so it isn't left invisible.
   */
  const closing = useRef(false)
  const close = useCallback(() => {
    const sheet = ref.current
    const backdrop = sheet?.parentElement
    if (closing.current) return
    // A field saves when it's left. The phone's back button closes the sheet
    // without leaving it first, which lost what was typed.
    const field = document.activeElement
    if (field instanceof HTMLElement && sheet?.contains(field)) field.blur()
    if (!sheet || !backdrop || prefersReducedMotion()) {
      onCloseRef.current()
      return
    }
    closing.current = true
    // A sheet closed while still rising: its rise animation would otherwise
    // keep overriding the transform below.
    sheet.style.animation = 'none'
    sheet.style.transition = `transform ${SHEET_OUT_MS}ms cubic-bezier(0.4, 0, 1, 1)`
    // On a desktop a sheet is a window in the middle of the screen, so it only
    // sinks a little as it fades.
    sheet.style.transform = isDesktop() ? 'translateY(24px)' : 'translateY(100%)'
    backdrop.style.animation = 'none'
    backdrop.style.transition = `opacity ${SHEET_OUT_MS}ms ease`
    backdrop.style.opacity = '0'
    backdrop.style.pointerEvents = 'none'
    window.setTimeout(() => {
      onCloseRef.current()
      requestAnimationFrame(() => {
        if (!sheet.isConnected) return
        closing.current = false
        for (const el of [sheet, backdrop]) {
          el.style.transition = ''
          el.style.transform = ''
          el.style.opacity = ''
          el.style.pointerEvents = ''
        }
      })
    }, SHEET_OUT_MS)
  }, [])

  // The phone's back button does what the in-app → does, or closes the
  // sheet when this is the first step.
  usePhoneBack(onBack ?? close)
  useFocusTrap(ref)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Only the top sheet: a picker opened from a dish's page shouldn't take
      // the page down with it.
      const open = document.querySelectorAll('.sheet-backdrop')
      if (e.key === 'Escape' && open[open.length - 1] === ref.current?.parentElement) close()
    }
    document.addEventListener('keydown', onKey)
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    ref.current?.focus()
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = previous
    }
  }, [close])

  /**
   * Pulling down from the top of the sheet closes it, while every touch
   * scrolls natively, with the browser's own momentum.
   *
   * Nothing here may stand between the finger and the browser's scrolling.
   * The first version drove scrolling by hand (touch-action: none, scrollTop
   * set on every pointermove), which had no momentum at all. The second
   * gave scrolling back but kept touch-action: pan-y and a non-passive
   * touchmove listener that could preventDefault, and on iPhone the scroll
   * still stopped dead when the finger lifted. So every listener is passive
   * now and the sheet has no touch-action of its own.
   *
   * Nothing needs blocking anyway: when the content is already at the top
   * and the finger moves down, there's nothing for the browser to scroll,
   * so the sheet can simply follow the finger. overscroll-behavior: none
   * (theme.css) stops the browser's own bounce from playing at the same
   * time. The drag writes the transform straight onto the element instead
   * of through React state, so dragging doesn't re-render the sheet's
   * content on every frame.
   */
  useEffect(() => {
    const sheet = ref.current
    if (!sheet) return
    let startY = 0
    let tracking = false
    let dragging = false
    let offset = 0

    const place = (y: number) => {
      offset = y
      sheet.style.transform = y ? `translateY(${y}px)` : ''
      sheet.style.opacity = y ? String(Math.max(0.5, 1 - y / 300)) : ''
    }
    const release = () => {
      if (dragging) {
        if (offset > SHEET_CLOSE_THRESHOLD) {
          close()
        } else {
          sheet.style.transition = 'transform 0.2s ease, opacity 0.2s ease'
          place(0)
        }
      }
      tracking = false
      dragging = false
    }

    // Closing is only possible when nothing between the finger and the
    // sheet still has room to scroll up, so pulling down inside a scrolled
    // inner list (the dish picker's) scrolls that list back first.
    const atTop = (target: EventTarget | null) => {
      for (let el = target as HTMLElement | null; el && el !== sheet; el = el.parentElement) {
        if (el.scrollTop > 0 && el.scrollHeight > el.clientHeight) return false
      }
      return sheet.scrollTop <= 0
    }

    // The pinned header (grip and title) closes the sheet from anywhere:
    // with the content scrolled far down, pulling the header moves the
    // whole sheet, so a long form doesn't have to be scrolled back up first.
    const onHead = (target: EventTarget | null) =>
      target instanceof Node && !!sheet.querySelector('.sheet__head')?.contains(target)

    const onStart = (e: TouchEvent) => {
      tracking = e.touches.length === 1 && (onHead(e.target) || atTop(e.target))
      dragging = false
      if (tracking) startY = e.touches[0].clientY
    }
    const onMove = (e: TouchEvent) => {
      if (!tracking) return
      const dy = e.touches[0].clientY - startY
      if (!dragging) {
        // A first move upward is an ordinary scroll; leave it alone.
        if (dy < 0) {
          tracking = false
          return
        }
        if (dy < 4) return
        dragging = true
        sheet.style.transition = 'none'
      }
      place(Math.max(0, dy))
    }

    const passive = { passive: true }
    sheet.addEventListener('touchstart', onStart, passive)
    sheet.addEventListener('touchmove', onMove, passive)
    sheet.addEventListener('touchend', release, passive)
    sheet.addEventListener('touchcancel', release, passive)
    return () => {
      sheet.removeEventListener('touchstart', onStart)
      sheet.removeEventListener('touchmove', onMove)
      sheet.removeEventListener('touchend', release)
      sheet.removeEventListener('touchcancel', release)
    }
  }, [close])

  /**
   * Keeps the sheet above the on-screen keyboard. Android shrinks the page
   * when the keyboard opens, so there this does nothing; an iPhone leaves the
   * page full height and slides the keyboard over it, so the sheet (pinned to
   * the page's bottom) ended up behind the keyboard and the view jumped down
   * to the text field. The gap between the bottom of what's visible and the
   * bottom of the page is the keyboard; the backdrop is padded by that much,
   * and the sheet capped to what's left.
   */
  useEffect(() => {
    const vv = window.visualViewport
    const sheet = ref.current
    const backdrop = sheet?.parentElement
    if (!vv || !sheet || !backdrop) return
    const fit = () => {
      const keyboard = Math.max(0, window.innerHeight - vv.height - vv.offsetTop)
      backdrop.style.paddingBottom = keyboard ? `${keyboard}px` : ''
      sheet.style.maxHeight = keyboard ? `${Math.round(vv.height * 0.92)}px` : ''
    }
    vv.addEventListener('resize', fit)
    vv.addEventListener('scroll', fit)
    return () => {
      vv.removeEventListener('resize', fit)
      vv.removeEventListener('scroll', fit)
    }
  }, [])

  /**
   * With a mouse there's no touch gesture, so the grip strip is the drag
   * handle (wheel scrolling is native). The pointer is only captured once a
   * drag is under way: capturing on pointerdown would retarget a plain
   * click's pointerup and break the buttons inside.
   */
  const mouseDrag = useRef<{ startY: number; offset: number } | null>(null)
  const onGripDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') return
    mouseDrag.current = { startY: e.clientY, offset: 0 }
  }
  const onGripMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = mouseDrag.current
    const sheet = ref.current
    if (!drag || !sheet) return
    drag.offset = Math.max(0, e.clientY - drag.startY)
    if (drag.offset > 0) {
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch {
        // Only keeps tracking when the cursor strays off the grip.
      }
    }
    sheet.style.transition = 'none'
    sheet.style.transform = drag.offset ? `translateY(${drag.offset}px)` : ''
  }
  const onGripUp = () => {
    const drag = mouseDrag.current
    const sheet = ref.current
    mouseDrag.current = null
    if (!drag || !sheet) return
    if (drag.offset > SHEET_CLOSE_THRESHOLD) return close()
    sheet.style.transition = 'transform 0.2s ease'
    sheet.style.transform = ''
  }

  // Portaled to document.body for the same reason as Modal above — rendered
  // inline inside a screen's .tab-panel, this fixed-position sheet was
  // getting trapped in that ancestor's stacking context (from its mount
  // animation's `will-change`) and painting behind the topbar/nav dock
  // instead of above them, cutting off the sheet's own bottom edge.
  return createPortal(
    <div
      className="sheet-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div
        ref={ref}
        className={glass ? 'sheet sheet--glass' : 'sheet'}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
      >
        <div className="sheet__head">
          <div
            className="sheet__grip-area"
            onPointerDown={onGripDown}
            onPointerMove={onGripMove}
            onPointerUp={onGripUp}
            onPointerCancel={onGripUp}
          >
            <div className="sheet__grip" />
          </div>
          <div className="row row--between" style={{ paddingBottom: 12 }}>
            <div className="row" style={{ gap: 8, minWidth: 0 }}>
              {/* RTL: "back" points right, toward where the flow started. */}
              {onBack && (
                <button className="btn btn--ghost btn--icon btn--sm" onClick={onBack} aria-label="חזרה">
                  →
                </button>
              )}
              {heading ?? <h2 className="sheet__title">{title}</h2>}
            </div>
            <button className="btn btn--ghost btn--icon btn--sm" onClick={close} aria-label="סגירה">
              ✕
            </button>
          </div>
        </div>
        {typeof children === 'function' ? children(close) : children}
      </div>
    </div>,
    document.body,
  )
}

export function EmptyState({
  icon,
  title,
  body,
  action,
}: {
  icon: string
  title: string
  body: string
  action?: ReactNode
}) {
  return (
    <div className="empty">
      <div className="empty__icon" aria-hidden="true">
        {icon}
      </div>
      <div className="empty__title">{title}</div>
      <p className="empty__body">{body}</p>
      {action}
    </div>
  )
}

export function Notice({
  children,
  warn,
  onDismiss,
}: {
  children: ReactNode
  warn?: boolean
  /** When set, the notice gets an ✕ that hides it. */
  onDismiss?: () => void
}) {
  return (
    <div className={warn ? 'notice notice--warn' : 'notice'} role="status">
      <Icon name={warn ? 'warning' : 'info'} size={17} strokeWidth={2} style={{ flex: 'none', marginTop: 1 }} />
      <span style={{ flex: 1 }}>{children}</span>
      {onDismiss && (
        <button type="button" className="notice__close" onClick={onDismiss} aria-label="הסתרת ההודעה">
          ✕
        </button>
      )}
    </div>
  )
}

/**
 * A labelled part of a form. `group` is for one made of buttons: inside a
 * <label>, a tap on the text presses the first button in it, which quietly
 * changed the value.
 */
export function Field({
  label,
  hint,
  error,
  group,
  children,
}: {
  label: string
  hint?: string
  error?: string
  group?: boolean
  children: ReactNode
}) {
  const id = useId()
  const Box = group ? 'div' : 'label'
  return (
    <Box className="field" {...(group ? { role: 'group', 'aria-labelledby': id } : {})}>
      <span className="label" id={id}>
        {label}
      </span>
      {children}
      {hint && !error && <span className="field__hint">{hint}</span>}
      {error && (
        <span className="field__error" role="alert">
          {error}
        </span>
      )}
    </Box>
  )
}

/**
 * A number box that can be emptied while typing. Bound straight to the
 * number, clearing it to type a new value snapped right back to the
 * fallback (0 minutes, 1 diner) with the cursor stuck behind it. It keeps
 * its own text instead, saves each valid number as it's typed, and only
 * puts the last saved value back if it's left empty or invalid.
 *
 * `lazy` waits until the box is left (or Enter): for a number whose every
 * change does real work, where typing 12 shouldn't first act on the 1.
 *
 * A number past `max` counts as `max`, and the box says so once it's left.
 */
export function NumberInput({
  value,
  min,
  max,
  onCommit,
  lazy = false,
  label,
}: {
  value: number
  min: number
  max: number
  onCommit: (n: number) => void
  lazy?: boolean
  /** For a box that isn't inside a Field, which would name it. */
  label?: string
}) {
  const [text, setText] = useState(String(value))
  // Something was typed and not acted on yet. Without it, only touching the box
  // sent back the number it was opened with, over one that had since arrived
  // from the other phone.
  const typed = useRef(false)
  useEffect(() => {
    if (!typed.current) setText(String(value))
  }, [value])
  const parse = (raw: string): number | null => {
    const n = Math.round(Number(raw))
    return raw.trim() !== '' && Number.isFinite(n) && n >= min ? Math.min(n, max) : null
  }
  const commitTyped = () => {
    const n = lazy && typed.current ? parse(text) : null
    typed.current = false
    if (n !== null && n !== value) onCommit(n)
    return n
  }
  // Leaving the screen straight from the box doesn't always blur it first.
  const latestCommit = useRef(commitTyped)
  latestCommit.current = commitTyped
  useEffect(() => () => void latestCommit.current(), [])
  return (
    <input
      className="field__input"
      type="number"
      inputMode="numeric"
      aria-label={label}
      min={min}
      max={max}
      value={text}
      onChange={(e) => {
        typed.current = true
        setText(e.target.value)
        const n = parse(e.target.value)
        if (!lazy && n !== null) onCommit(n)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
      onBlur={() => {
        setText(String(commitTyped() ?? value))
      }}
    />
  )
}

/** FR-6.1 — הכל / עד 20 / עד 40 / מעל 40. */
export const TIME_FILTERS: { label: string; filter: TimeFilter }[] = [
  { label: 'הכל', filter: { max: null, min: null } },
  { label: "עד 20 דק'", filter: { max: 20, min: null } },
  { label: "עד 40 דק'", filter: { max: 40, min: null } },
  { label: "מעל 40 דק'", filter: { max: null, min: 40 } },
]

/**
 * The prep-time filter as one button (the roulette and the library): shows
 * the current choice and drops a small menu of the four down from itself.
 * The row of four chips it replaced took a whole line, for a setting that's
 * changed now and then. A menu by the button rather than a sheet from the
 * bottom, so the choice opens where the finger already is.
 */
export function TimeFilterButton({
  value,
  onChange,
}: {
  value: TimeFilter
  onChange: (v: TimeFilter) => void
}) {
  const [open, setOpen] = useState(false)
  const isCurrent = (f: TimeFilter) => value.max === f.max && value.min === f.min
  const current = TIME_FILTERS.find((f) => isCurrent(f.filter)) ?? TIME_FILTERS[0]

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  return (
    <div className="time-filter">
      <button
        type="button"
        className="time-btn glass"
        aria-label={`סינון לפי זמן הכנה: ${current.label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="clock" size={18} />
        {current.label}
        <Icon name="expand" size={18} className={open ? 'time-btn__chevron--open' : undefined} />
      </button>
      {open && (
        <>
          {/* Anywhere outside the menu closes it. */}
          <button type="button" className="time-menu__backdrop" aria-label="סגירה" onClick={() => setOpen(false)} />
          <div className="time-menu" role="menu" aria-label="זמן הכנה">
            {TIME_FILTERS.map((f) => (
              <button
                key={f.label}
                type="button"
                role="menuitemradio"
                aria-checked={isCurrent(f.filter)}
                className="time-menu__item"
                onClick={() => {
                  onChange(f.filter)
                  setOpen(false)
                }}
              >
                {f.label}
                {isCurrent(f.filter) && <Icon name="check" size={18} />}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

/**
 * One choice out of a list, picked in the app's own sheet. A <select> opens
 * the phone's picker instead, in the phone's colours and font, which looked
 * like it belonged to another app.
 */
export function Picker<T extends string>({
  title,
  value,
  options,
  onChange,
  className,
  label,
  chevron,
}: {
  title: string
  value: T
  /** `picture`: an emoji shown on a small disc at the end of the choice. */
  options: { value: T; label: string; picture?: string }[]
  onChange: (value: T) => void
  className?: string
  /** What is being chosen, for screen readers; the sheet's title when left out. */
  label?: string
  chevron?: boolean
}) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const current = options.find((o) => o.value === value)?.label ?? value
  return (
    <>
      <button
        ref={button}
        type="button"
        className={className}
        aria-label={`${label ?? title}: ${current}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        {current}
        {chevron && <Icon name="expand" size={18} />}
      </button>
      {open && (
        <Sheet
          glass
          title={title}
          onClose={() => {
            setOpen(false)
            button.current?.focus({ preventScroll: true })
          }}
        >
          {(close) => (
            <div className={`picker${options.some((o) => o.picture) ? ' picker--pictures' : ''}`} role="radiogroup" aria-label={title}>
              {options.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  role="radio"
                  aria-checked={o.value === value}
                  className="picker__item"
                  onClick={() => {
                    if (o.value !== value) onChange(o.value)
                    close()
                  }}
                >
                  {o.label}
                  {o.picture && (
                    <span className="picker__picture" aria-hidden="true">
                      {o.picture}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </Sheet>
      )}
    </>
  )
}

/**
 * A sheet's title that is also where the name is changed. It looks like the
 * title, with a small pencil to say it can be tapped. A textarea, since a long
 * name takes two lines; the box round it carries the same text unseen, which is
 * what makes it grow (theme.css).
 */
export function SheetName({
  value,
  onChange,
  onDone,
  label,
}: {
  value: string
  onChange: (name: string) => void
  /** Left the field, or pressed Enter: the time to save. */
  onDone: () => void
  label: string
}) {
  return (
    <label className="sheet-name">
      <span className="sheet__title sheet-name__box" data-value={value}>
        <textarea
          rows={1}
          cols={1}
          value={value}
          maxLength={60}
          aria-label={label}
          enterKeyHint="done"
          onChange={(e) => onChange(e.target.value.replace(/\n/g, ' '))}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            e.currentTarget.blur()
          }}
          onBlur={onDone}
        />
      </span>
      <Icon name="edit" size={18} />
    </label>
  )
}

/** A long part of a dish's page, closed until its title is pressed. */
export function FoldCard({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="card fold-card">
      <button type="button" className="fold-card__head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="ing-title">
          {title}
          {!!count && <span className="ing-count">{count}</span>}
        </span>
        <Icon name="expand" size={24} />
      </button>
      {open && <div className="fold-card__body">{children}</div>}
    </div>
  )
}

/**
 * A part of a dish's page that's read far more often than it's changed: closed
 * it's a title and one short summary, and only its pencil opens the fields.
 * The rest of the card does nothing when tapped, so scrolling past can't open it.
 */
export function EditCard({
  title,
  count,
  summary,
  editLabel,
  children,
}: {
  title: string
  count?: number
  summary: ReactNode
  /** What the pencil does, for screen readers and the tooltip. */
  editLabel: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const label = open ? 'סיום עריכה' : editLabel
  return (
    <div className="card edit-card">
      <div className="row row--between">
        <span className="ing-title">
          {title}
          {!!count && <span className="ing-count">{count}</span>}
        </span>
        <button
          type="button"
          className={`btn btn--icon btn--sm ${open ? 'btn--primary' : 'btn--ghost'}`}
          aria-expanded={open}
          aria-label={label}
          title={label}
          onClick={() => setOpen((o) => !o)}
        >
          <Icon name={open ? 'check' : 'edit'} size={18} />
        </button>
      </div>
      {open ? <div className="edit-card__fields">{children}</div> : <div className="edit-card__summary">{summary}</div>}
    </div>
  )
}

/** A number between a − and a + button. */
export function Stepper({
  value,
  min,
  max,
  onStep,
  label,
  lessLabel,
  moreLabel,
  text = String(value),
  children,
}: {
  value: number
  min: number
  max: number
  onStep: (by: 1 | -1) => void
  /** What's being counted, for a screen reader; so are the two buttons' names. */
  label: string
  lessLabel: string
  moreLabel: string
  /** The value as shown, when it's more than the number ("3 ימים"). */
  text?: string
  /** Shown in place of the value: a box to type it in, say. */
  children?: ReactNode
}) {
  return (
    <div className="counter" role="group" aria-label={label}>
      <button
        type="button"
        className="btn btn--glass btn--icon"
        aria-label={lessLabel}
        disabled={value <= min}
        onClick={() => onStep(-1)}
      >
        −
      </button>
      {children ?? (
        <span className="counter__value" aria-live="polite">
          {text}
        </span>
      )}
      <button
        type="button"
        className="btn btn--glass btn--icon"
        aria-label={moreLabel}
        disabled={value >= max}
        onClick={() => onStep(1)}
      >
        +
      </button>
    </div>
  )
}

/** The days a cook covers, 1 to the app-wide ceiling, or to `max`: what's left of its week. */
export function CoverDaysStepper({
  value,
  max = MAX_COVER_DAYS,
  onChange,
}: {
  value: number
  max?: number
  onChange: (days: number) => void
}) {
  return (
    <Stepper
      value={value}
      min={1}
      max={max}
      onStep={(by) => onChange(value + by)}
      label="מספר ימים"
      lessLabel="יום אחד פחות"
      moreLabel="יום אחד יותר"
      text={value === 1 ? 'יום' : `${value} ימים`}
    />
  )
}

/**
 * "How many days does this cook cover?" — one chip per day, up to the dish's
 * max_cover_days and no further. The chips past the limit used to show up
 * greyed out, which read as "not right now" rather than "this dish doesn't
 * stretch that far"; now they simply aren't there, and the hint says why.
 */
export function CoverDaysChips({
  value,
  max,
  fits = MAX_COVER_DAYS,
  onChange,
}: {
  value: number
  /** The dish's max_cover_days; 4 (the app-wide ceiling) for a combo. */
  max: number
  /** How many days the cook has room for from its day (coverLimit), when the day is known. */
  fits?: number
  onChange: (days: number) => void
}) {
  // The chips offer what the dish is set up for; "אחר" opens a counter up to
  // the app-wide ceiling, for the time it's a bigger pot than usual. A dish
  // that already reaches the ceiling has nothing more to offer there.
  const limit = Math.min(fits, Math.max(1, max))
  const [custom, setCustom] = useState(value > limit)
  const showCounter = custom || value > limit
  const label = (n: number) => (n === 1 ? 'יום' : `${n} ימים`)
  return (
    <>
      <div className="chips">
        {Array.from({ length: limit }, (_, i) => i + 1).map((n) => (
          <button
            key={n}
            type="button"
            className="chip"
            aria-pressed={!showCounter && value === n}
            onClick={() => {
              setCustom(false)
              onChange(n)
            }}
          >
            {label(n)}
          </button>
        ))}
        {limit < fits && (
          <button
            type="button"
            className="chip"
            aria-pressed={showCounter}
            onClick={() => {
              setCustom(true)
              if (value <= limit) onChange(limit + 1)
            }}
          >
            אחר
          </button>
        )}
      </div>
      {showCounter && <CoverDaysStepper value={value} max={fits} onChange={onChange} />}
      {value > Math.max(1, max) && <span className="field__hint">{extraDaysHint(max)}</span>}
      {fits < MAX_COVER_DAYS && (
        <span className="field__hint">{coverLimitHint(fits)}</span>
      )}
      {limit < fits && !showCounter && (
        <span className="field__hint">
          {limit === 1
            ? 'המנה הזו מוגדרת כמספיקה ליום אחד.'
            : `המנה הזו מוגדרת כמספיקה לעד ${limit} ימים.`}{' '}
          ליותר ימים בחר ״אחר״.
        </span>
      )}
    </>
  )
}

/** A dish's amounts are for its own days (dishPortions), and don't grow when a cook covers more. */
export const extraDaysHint = (dishDays: number) =>
  `המנה מוגדרת ${dishDays > 1 ? `ל־${dishDays} ימים` : 'ליום אחד'}, והכמויות לא גדלות עם הימים הנוספים. כדי לקנות יותר, הגדל את הכמויות בדף המנה.`

/** Why a cook can't cover more days (see coverLimit). */
export const coverLimitHint = (fits: number) =>
  fits === 1
    ? 'אפשר לכסות רק את היום הזה, כי אחריו יש בישול אחר או שהשבוע נגמר.'
    : `אפשר לכסות עד ${fits} ימים, עד הבישול הבא או סוף השבוע.`

/**
 * ♥ on a dish — a favorite comes up more often in the roulette and the
 * planner (engine/favorites.ts). One shared toggle so the dish page and the
 * roulette's result window look and read the same.
 */
export function FavoriteToggle({
  on,
  onChange,
  block = true,
}: {
  on: boolean
  onChange: (on: boolean) => void
  block?: boolean
}) {
  return (
    <button
      type="button"
      className={`btn btn--ghost btn--sm${block ? ' btn--block' : ''}`}
      style={block ? { marginBottom: 12 } : undefined}
      aria-pressed={on}
      onClick={() => onChange(!on)}
    >
      <span style={{ color: on ? 'var(--danger)' : 'var(--mut)' }} aria-hidden="true">
        {on ? '♥' : '♡'}
      </span>{' '}
      {on ? 'מועדפת, תעלה ברולטה יותר' : 'סמן כמועדפת'}
    </button>
  )
}
