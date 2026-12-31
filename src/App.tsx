import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { AppProvider, useApp, useSyncStatus } from './state'
import { WeekScreen } from './screens/WeekScreen'
import { loadPlate3D, RouletteScreen } from './screens/RouletteScreen'
import { LibraryScreen } from './screens/LibraryScreen'
import { FridgeScreen } from './screens/FridgeScreen'
import { ShoppingScreen } from './screens/ShoppingScreen'
import { SettingsScreen } from './screens/SettingsScreen'
import { Onboarding } from './screens/Onboarding'
import { Icon } from './components/Icon'
import type { IconName } from './components/Icon'
import { pillClasses, placePill } from './components/GlassSegmented'
import type { PillPlace } from './components/GlassSegmented'
import { useIsDesktop } from './components/device'
import { ShellContext, Wallpaper, barColorFor, useGlidingColor, useImageSample } from './components/shell'
import { dayName } from './engine/dates'
import { usePushSchedule } from './sync/push'
import { usePreloadDishPhotos } from './services/preloadPhotos'

type Tab = 'week' | 'roulette' | 'library' | 'fridge' | 'shopping' | 'settings'

// The redesign's order: the roulette sits in the middle, where a thumb rests.
const TABS: { id: Tab; label: string; icon: IconName }[] = [
  { id: 'week', label: 'השבוע', icon: 'calendar' },
  { id: 'library', label: 'מאגר', icon: 'list' },
  { id: 'roulette', label: 'רולטה', icon: 'wheel' },
  { id: 'fridge', label: 'במקרר', icon: 'fridge' },
  { id: 'shopping', label: 'קניות', icon: 'cart' },
]

function Shell() {
  const { household, ready, resolvedTheme } = useApp()
  // A desktop gets a side menu (SideNav) in place of the bottom bar.
  const desktop = useIsDesktop()
  const [tab, setTab] = useState<Tab>('week')
  const mainRef = useRef<HTMLElement | null>(null)
  // The page keeps room for its scrollbar at its left edge, as wide as the
  // browser makes it (none on an iPhone). The header isn't in the scroller, so
  // it's told that width, to end where the page's content does.
  const setMain = useCallback((el: HTMLElement | null) => {
    mainRef.current = el
    el?.parentElement?.style.setProperty('--gutter', `${el.offsetWidth - el.clientWidth}px`)
  }, [])
  // Which side the new screen comes in from: the side of the tab that was
  // tapped, as it sits in the bar (right to left, the bar's order), so the
  // move reads as going along the bar. Settings rises from below.
  // Worked out while rendering, so the new panel's first frame already has
  // it (a state set after the render could arrive a frame late).
  const prevTabRef = useRef<Tab>(tab)
  const panelFromRef = useRef<React.CSSProperties | undefined>(undefined)
  if (prevTabRef.current !== tab) {
    const prev = prevTabRef.current
    prevTabRef.current = tab
    const order = (t: Tab) => TABS.findIndex((x) => x.id === t)
    panelFromRef.current =
      // The desktop's menu runs down the side, so there every screen rises.
      desktop || tab === 'settings' || prev === 'settings'
        ? ({ '--panel-dx': '0px', '--panel-dy': '14px' } as React.CSSProperties)
        : // Later in the bar is further left (RTL): it comes in from the left.
          ({ '--panel-dx': order(tab) > order(prev) ? '-28px' : '28px', '--panel-dy': '0px' } as React.CSSProperties)
  }
  const panelFrom = panelFromRef.current
  // Every screen opens at its top: they all share one scroller, so the new
  // one used to open as far down as the last one was scrolled.
  useLayoutEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0
  }, [tab])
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
  // Every dish photo loads in the background on open, so the library never
  // shows empty frames on its first scroll.
  usePreloadDishPhotos(household?.id)
  // The roulette's 3D plate (Three.js, in its own file), fetched once the
  // app has settled, so the flat plate never shows first.
  useEffect(() => {
    const id = setTimeout(() => void loadPlate3D(), 2500)
    return () => clearTimeout(id)
  }, [])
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
  const [pillRect, setPillRect] = useState<PillPlace | null>(null)
  const pillRef = useRef<HTMLDivElement>(null)
  const [pillSettling, setPillSettling] = useState(false)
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
    const box = (el: HTMLElement) => {
      const r = el.getBoundingClientRect()
      return { offset: r.left - navBox.left, width: r.width }
    }
    setPillRect(placePill(pillRef.current, box(itemEl), [...itemRefs.current.values()].map(box)))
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
  }, [displayTab, updatePill, household, desktop])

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
  // tab it's over at that moment — committed to `tab` with a little
  // settle-bounce on the pill, never mid-drag.
  const onNavPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    dragPointerId.current = e.pointerId
    setPillSettling(false)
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
    if (dragTabRef.current) setTab(dragTabRef.current)
    dragTabRef.current = null
    setDragTab(null)
    setPillSettling(true)
  }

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
    <div className={`app${desktop ? ' app--side' : ''}`}>
      {desktop && <SideNav tab={tab} onSelect={setTab} />}
      <header className="topbar">
        <div className="topbar__text">
          <h1 className={`topbar__title${title.length > 8 ? ' topbar__title--long' : ''}`}>
            {/* The app's own logo, the same as its home-screen icon. On a
                desktop it's at the top of the side menu instead. */}
            {!desktop && (
              <img className="topbar__logo" src={`${import.meta.env.BASE_URL}logo-mark.png`} alt="" width={36} height={36} />
            )}
            {/* Keyed by the title, so a new one fades in rather than
                swapping in place. */}
            <span key={title} className="topbar__title-text">{title}</span>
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

        {!desktop && <button
          className="btn btn--glass btn--icon topbar__gear"
          aria-label={tab === 'settings' ? 'חזרה' : 'הגדרות'}
          onClick={() => {
            if (tab === 'settings') {
              setTab(beforeSettings)
            } else {
              setBeforeSettings(tab)
              setTab('settings')
            }
          }}
        >
          <Icon name={tab === 'settings' ? 'back' : 'gear'} size={20} />
        </button>}
      </header>

      <main ref={setMain} className={`app__main${tab === 'settings' ? ' app__main--no-nav' : ''}`}>
        {/* Keyed by tab so React remounts (not patches) the panel on every
            switch — that's what makes the fade/rise-in animation below
            replay every time, instead of only on first load. */}
        <div key={tab} className="tab-panel" style={panelFrom}>
          {tab === 'week' && (
            <WeekScreen
              householdId={household.id}
              onGoToRoulette={(date) => {
                setRouletteDate(date ?? null)
                setTab('roulette')
              }}
              weekOffset={weekOffset}
              onWeekOffsetChange={setWeekOffset}
            />
          )}
          {tab === 'roulette' && (
            <RouletteScreen
              householdId={household.id}
              onGoToLibrary={() => setTab('library')}
              targetDate={rouletteDate}
              onTargetDone={() => setTab('week')}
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
      {!desktop && <div className={`nav-dock${tab === 'settings' ? ' nav-dock--away' : ''}`}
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
              ref={pillRef}
              className={pillClasses(pillRect)}
              style={{ width: pillRect.width, transform: `translateX(${pillRect.offset}px)` }}
            >
              {/* Position (outer, transform) and the settle squash (inner)
                  animate separately on purpose — both are transforms, and
                  one element can't run two independent transform animations
                  (an inline translateX plus a keyframe's scaleX) at once
                  without one silently overwriting the other. */}
              <div
                className={`nav__pill-fill${pillSettling ? ' nav__pill-fill--settle' : ''}`}
                onAnimationEnd={() => setPillSettling(false)}
              />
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
              onClick={() => setTab(t.id)}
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
      </div>}
    </div>
    </ShellContext.Provider>
  )
}

/**
 * The desktop's main menu: a glass column down the right side with every
 * screen by name, settings included (it has no header button there).
 */
function SideNav({ tab, onSelect }: { tab: Tab; onSelect: (t: Tab) => void }) {
  const item = (id: Tab, label: string, icon: IconName) => (
    <button
      key={id}
      type="button"
      className={`side-nav__item${id === 'roulette' ? ' side-nav__item--roulette' : ''}`}
      aria-current={tab === id ? 'page' : undefined}
      onClick={() => onSelect(id)}
    >
      <Icon name={icon} size={22} strokeWidth={tab === id ? 2.2 : 1.7} />
      {/* Hidden from sight, not from a screen reader, on a phone lying on its side. */}
      <span className="side-nav__label">{label}</span>
    </button>
  )
  return (
    <nav className="side-nav glass" aria-label="ניווט ראשי">
      <div className="side-nav__brand">
        <img className="topbar__logo" src={`${import.meta.env.BASE_URL}logo-mark.png`} alt="" width={36} height={36} />
        <span className="side-nav__label">בישולי</span>
      </div>
      {TABS.map((t) => item(t.id, t.label, t.icon))}
      <div className="side-nav__spacer" />
      {item('settings', 'הגדרות', 'gear')}
    </nav>
  )
}

export default function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  )
}
