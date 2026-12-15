import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { AppProvider, useApp, useSyncStatus } from './state'
import { WeekScreen } from './screens/WeekScreen'
import { RouletteScreen } from './screens/RouletteScreen'
import { LibraryScreen } from './screens/LibraryScreen'
import { FridgeScreen } from './screens/FridgeScreen'
import { ShoppingScreen } from './screens/ShoppingScreen'
import { SettingsScreen } from './screens/SettingsScreen'
import { Onboarding } from './screens/Onboarding'
import { Icon } from './components/Icon'
import type { IconName } from './components/Icon'
import { ShellContext, Wallpaper, barColorFor, useGlidingColor, useImageSample } from './components/shell'
import { dayName } from './engine/dates'
import { usePushSchedule } from './sync/push'

type Tab = 'week' | 'roulette' | 'library' | 'fridge' | 'shopping' | 'settings'

// The redesign's order: the roulette sits in the middle, where a thumb rests.
const TABS: { id: Tab; label: string; icon: IconName }[] = [
  { id: 'week', label: 'השבוע', icon: 'calendar' },
  { id: 'library', label: 'מאגר', icon: 'list' },
  { id: 'roulette', label: 'רולטה', icon: 'wheel' },
  { id: 'fridge', label: 'במקרר', icon: 'fridge' },
  { id: 'shopping', label: 'קניות', icon: 'cart' },
]

// Where each screen sits from right to left, for the direction of the slide
// between two of them. Settings counts as past the last tab: it's opened
// from the header, on the far (left) side.
const TAB_ORDER: Tab[] = ['week', 'library', 'roulette', 'fridge', 'shopping', 'settings']

function Shell() {
  const { household, ready, resolvedTheme, setTheme } = useApp()
  const [tab, setTab] = useState<Tab>('week')
  /**
   * Every change of screen goes through here, so it can animate: the new
   * screen slides in from the side its tab is on (data-dir, read by
   * .tab-panel in theme.css).
   *
   * The browser's View Transitions were tried here, to slide the old screen
   * out as well. They freeze the whole page for a frame or two while the
   * old screen is photographed, and that landed exactly while the nav
   * bar's pill was gliding to the new tab, so the pill visibly jumped. A
   * smooth nav bar matters more than the old screen's exit.
   *
   * tabRef is set straight away, not on the next render: a tap on the nav
   * bar ends in both a pointerup and a click, and the second call must see
   * that the switch is already under way.
   */
  const tabRef = useRef<Tab>(tab)
  const goTo = useCallback((next: Tab) => {
    const prev = tabRef.current
    if (next === prev) return
    tabRef.current = next
    document.documentElement.dataset.dir = TAB_ORDER.indexOf(next) > TAB_ORDER.indexOf(prev) ? 'fwd' : 'back'
    setTab(next)
  }, [])
  // Settings has no bottom bar (see .nav-dock--away), so its header button
  // becomes a back arrow to wherever settings was opened from.
  const [beforeSettings, setBeforeSettings] = useState<Tab>('week')
  // Lifted out of WeekScreen so the topbar's centered date can track the
  // same this/last/next week choice as WeekScreen's own chips.
  const [weekOffset, setWeekOffset] = useState(0)
  // The day a spin is for, when the roulette was opened from an empty day on
  // the week screen. Dropped as soon as the roulette tab is left, so a later
  // visit through the nav bar is a plain spin again.
  const [rouletteDate, setRouletteDate] = useState<string | null>(null)
  useEffect(() => {
    if (tab !== 'roulette') setRouletteDate(null)
  }, [tab])
  // Keeps this phone's 18:00 cooking reminders in step with the plan.
  usePushSchedule(household?.id)
  const sync = useSyncStatus()

  // The photo behind everything, set by whichever screen is showing (see
  // components/shell.tsx), and the roulette buttons' colour sampled from it.
  const [wallpaper, setWallpaperState] = useState<string[]>([])
  const setWallpaper = useCallback((urls: string[]) => setWallpaperState(urls), [])
  const dark = resolvedTheme === 'dark'
  const sample = useImageSample(wallpaper[0])
  // The phone's status bar takes the colour of the top of the wallpaper, so
  // the screen reads as one picture up to the very edge instead of having a
  // solid strip across the top. Both theme-color tags get it (see index.html
  // for why there are two).
  const barColor = useGlidingColor(barColorFor(sample, dark, wallpaper.length === 0))
  useEffect(() => {
    for (const id of ['theme-color-light', 'theme-color-dark']) {
      document.getElementById(id)?.setAttribute('content', barColor)
    }
    // The same colour for the page's own top edge (.wall::after), so the
    // bar and the wallpaper meet without a seam even where the estimate
    // above is a few shades off the real blurred photo.
    document.documentElement.style.setProperty('--bar', barColor)
  }, [barColor])
  // Callback refs into state, not plain refs: the slots only exist once the
  // header has mounted, and the screens' portals need a re-render to see them.
  const [actionsSlot, setActionsSlot] = useState<HTMLElement | null>(null)
  const [subtitleSlot, setSubtitleSlot] = useState<HTMLElement | null>(null)
  const shell = useMemo(
    () => ({ actions: actionsSlot, subtitle: subtitleSlot, setWallpaper }),
    [actionsSlot, subtitleSlot, setWallpaper],
  )

  // "Glass capsule dock" — one pill that slides to whichever tab is active,
  // rather than each tab drawing its own. navRef anchors the pill's
  // position; itemRefs is how its left/width get measured against the
  // actual button rects (equal-width flex items today, but this stays
  // correct even if that ever changes).
  const navRef = useRef<HTMLElement>(null)
  const itemRefs = useRef(new Map<Tab, HTMLButtonElement>())
  // `offset` drives a CSS transform (translateX), not `left` — left/width
  // are layout properties, so animating them forces a layout recalculation
  // on every frame. That's cheap enough on a desktop browser to look fine,
  // but it's exactly the kind of per-frame layout thrash that shows up as
  // real stutter on a phone, especially on one big jump (a tap straight
  // across the bar) rather than the many tiny steps a slow drag produces.
  // transform is compositor-only — same smoothness regardless of distance
  // or device. Width itself never actually changes between tabs (they're
  // equal-width flex items), only on a resize, so it doesn't need to be
  // part of the animated path at all.
  const [pillRect, setPillRect] = useState<{ offset: number; width: number } | null>(null)
  const dragPointerId = useRef<number | null>(null)
  // Which tab a finger is currently over mid-drag — separate from `tab`
  // itself so the pill (and the icon colour) can chase the finger live
  // while the actual screen underneath only switches once the finger lifts
  // and that choice is committed. Null whenever there's no drag in progress.
  // Mirrored into a ref alongside the state: a fast drag can fire
  // pointerdown/move/up before React re-renders between them, and reading
  // `dragTab` state from the pointerup closure in that case would still see
  // its value from *before* the drag started — the ref is always current.
  const [dragTab, setDragTab] = useState<Tab | null>(null)
  const dragTabRef = useRef<Tab | null>(null)
  const displayTab = dragTab ?? tab

  const updatePill = useCallback((activeTab: Tab) => {
    const navEl = navRef.current
    const itemEl = itemRefs.current.get(activeTab)
    if (!navEl || !itemEl) {
      setPillRect(null)
      return
    }
    const navBox = navEl.getBoundingClientRect()
    const itemBox = itemEl.getBoundingClientRect()
    setPillRect({ offset: itemBox.left - navBox.left, width: itemBox.width })
  }, [])

  // useLayoutEffect, not useEffect — measuring after paint would let the
  // pill visibly jump into place on first load instead of just appearing
  // where it belongs.
  //
  // `household` is in the deps for a reason that isn't obvious from this
  // effect alone: on a cold load, Shell renders once (maybe several times)
  // before `ready`/`household` resolve, and during that stretch it returns
  // early below with no <nav> in the tree at all — so this effect's first
  // run finds no DOM to measure and leaves pillRect null. Once the real
  // nav mounts, `displayTab` hasn't changed (still the initial 'week'), so
  // without `household` here the effect would never fire again and the
  // pill would just never appear until the next tab switch.
  useLayoutEffect(() => {
    updatePill(displayTab)
  }, [displayTab, updatePill, household])

  useEffect(() => {
    const onResize = () => updatePill(displayTab)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [displayTab, updatePill])

  /** Which tab, if any, sits under this point right now. */
  const tabAt = (clientX: number, clientY: number): Tab | null => {
    for (const [id, el] of itemRefs.current) {
      const r = el.getBoundingClientRect()
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) return id
    }
    return null
  }

  // The drag lives on the bar itself, not on each button — that's what lets
  // a finger land on one tab and slide across the others with the pill
  // chasing it the whole way, the same gesture an iOS segmented control
  // uses. Only dragTab moves during the drag itself; the screen underneath
  // stays put until the finger actually lifts, which is what "picks" the
  // tab it's over at that moment, never mid-drag.
  const onNavPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    dragPointerId.current = e.pointerId
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // Capture is a nice-to-have; its failure shouldn't sink the gesture.
    }
    const hit = tabAt(e.clientX, e.clientY)
    dragTabRef.current = hit
    setDragTab(hit)
  }

  const onNavPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    if (dragPointerId.current !== e.pointerId) return
    const hit = tabAt(e.clientX, e.clientY)
    dragTabRef.current = hit
    setDragTab(hit)
  }

  const onNavPointerUp = (e: ReactPointerEvent<HTMLElement>) => {
    if (dragPointerId.current !== e.pointerId) return
    dragPointerId.current = null
    if (dragTabRef.current) goTo(dragTabRef.current)
    dragTabRef.current = null
    setDragTab(null)
  }

  // Each screen starts at its top: the scroller is shared between them, so
  // without this a screen opened after a long scroll through the library
  // would open scrolled down too.
  const mainRef = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0
  }, [tab])

  if (!ready) return <div className="app" />
  if (!household) return <Onboarding />

  const titles: Record<Tab, string> = {
    week: 'השבוע',
    roulette: rouletteDate ? `מה אוכלים ב${dayName(rouletteDate)}?` : 'מה אוכלים?',
    library: 'המאגר',
    fridge: 'במקרר',
    shopping: 'קניות',
    settings: 'הגדרות',
  }
  const title = titles[tab]
  return (
    <ShellContext.Provider value={shell}>
    <Wallpaper urls={wallpaper} />
    <div className="app">
      <header className="topbar">
        <div className="topbar__text">
          <h1 className={`topbar__title${title.length > 8 ? ' topbar__title--long' : ''}`}>
            {/* The app's own logo, the same as its home-screen icon. */}
            <img className="topbar__logo" src={`${import.meta.env.BASE_URL}logo-mark.png`} alt="" width={36} height={36} />
            <span className="topbar__title-text">{title}</span>
          </h1>
          <p className="topbar__sub">
            <span ref={setSubtitleSlot} className="topbar__sub-slot" />
            {sync.state === 'offline' && (
              <span className="topbar__sync" title="נשמר מקומית, יסונכרן כשתהיה רשת">
                <Icon name="signal-off" size={14} />
                לא מחובר
              </span>
            )}
            {sync.state === 'syncing' && <span className="topbar__sync">מסנכרן…</span>}
          </p>
        </div>

        <div ref={setActionsSlot} className="topbar__actions" />

        {/* Quick light/dark toggle — the sun/moon reflects the theme
            actually on screen right now (resolvedTheme), including when the
            setting itself is still "לפי המכשיר" (system). Tapping always
            commits to an explicit light/dark choice; picking "system" back
            stays a Settings-screen action via the three-way control there. */}
        <button
          className="btn btn--glass btn--icon"
          aria-label={resolvedTheme === 'dark' ? 'עבור למצב בהיר' : 'עבור למצב כהה'}
          onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
        >
          <Icon name={resolvedTheme === 'dark' ? 'moon' : 'sun'} size={20} />
        </button>

        <button
          className="btn btn--glass btn--icon"
          aria-label={tab === 'settings' ? 'חזרה' : 'הגדרות'}
          onClick={() => {
            if (tab === 'settings') {
              goTo(beforeSettings)
            } else {
              setBeforeSettings(tab)
              goTo('settings')
            }
          }}
        >
          <Icon name={tab === 'settings' ? 'back' : 'gear'} size={20} />
        </button>
      </header>

      <main ref={mainRef} className={`app__main${tab === 'settings' ? ' app__main--no-nav' : ''}`}>
        {/* Keyed by tab so React remounts (not patches) the panel on every
            switch: that's what replays the panel's slide-in every time
            (see goTo above), instead of only on first load. */}
        <div key={tab} className="tab-panel">
          {tab === 'week' && (
            <WeekScreen
              householdId={household.id}
              onGoToRoulette={(date) => {
                setRouletteDate(date ?? null)
                goTo('roulette')
              }}
              weekOffset={weekOffset}
              onWeekOffsetChange={setWeekOffset}
            />
          )}
          {tab === 'roulette' && (
            <RouletteScreen
              householdId={household.id}
              onGoToLibrary={() => goTo('library')}
              targetDate={rouletteDate}
              onTargetDone={() => goTo('week')}
            />
          )}
          {tab === 'library' && <LibraryScreen householdId={household.id} />}
          {tab === 'fridge' && <FridgeScreen householdId={household.id} />}
          {tab === 'shopping' && <ShoppingScreen householdId={household.id} />}
          {tab === 'settings' && <SettingsScreen householdId={household.id} />}
        </div>
      </main>

      {/* Hidden, not unmounted, on the settings screen: the bar stays measured
          (the sliding pill keeps its place) and slides back in on return. */}
      <div className={`nav-dock${tab === 'settings' ? ' nav-dock--away' : ''}`}
        {...(tab === 'settings' ? { inert: '', 'aria-hidden': true } : {})}
      >
        <nav
          ref={navRef}
          className="nav"
          aria-label="ניווט ראשי"
          onPointerDown={onNavPointerDown}
          onPointerMove={onNavPointerMove}
          onPointerUp={onNavPointerUp}
          onPointerCancel={onNavPointerUp}
        >
          {pillRect && (
            <div
              className="nav__pill"
              style={{ width: pillRect.width, transform: `translateX(${pillRect.offset}px)` }}
            >
              <div className="nav__pill-fill" />
            </div>
          )}
          {TABS.map((t) => (
            <button
              key={t.id}
              ref={(el) => {
                if (el) itemRefs.current.set(t.id, el)
                else itemRefs.current.delete(t.id)
              }}
              className={`nav__item${t.id === 'roulette' ? ' nav__item--roulette' : ''}`}
              aria-current={displayTab === t.id ? 'page' : undefined}
              aria-label={t.label}
              onClick={() => goTo(t.id)}
            >
              {/* The roulette button is filled with the wallpaper's colour
                  (--tint), so it always stands out from the glass bar. */}
              {t.id === 'roulette' && <span className="nav__tint" aria-hidden="true" />}
              <span className="nav__icon">
                <Icon name={t.icon} size={24} strokeWidth={displayTab === t.id ? 2.2 : 1.7} />
              </span>
            </button>
          ))}
        </nav>
      </div>
    </div>
    </ShellContext.Provider>
  )
}

export default function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  )
}
