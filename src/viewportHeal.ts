/**
 * Works around an iOS bug in the installed (home-screen, standalone) app: the
 * first time the keyboard opens, the page's viewport shrinks by roughly the
 * height of the keyboard's accessory bar (about 59pt on a Pro Max) and never
 * grows back until the app is force-quit. `innerHeight`, `100dvh` and the
 * fixed layers all stay short, so the bottom bar floats too high and a dead
 * band of the plain page background shows under it for the rest of the
 * session. It showed up after typing in the library's search.
 *
 * Nothing in CSS fixes it (100vh / 100dvh / height: 100% all report the shrunk
 * size, and `interactive-widget` is ignored in standalone). What does work is
 * making WebKit lay the page out again from scratch: hide the app's root for
 * one synchronous reflow and show it again. React's DOM is untouched, so no
 * state is lost; only scroll positions are reset by `display: none`, which is
 * why they are saved and put back.
 *
 * Only runs on iOS in standalone mode, and only when the viewport is
 * measurably shorter than the tallest it has been at this width (so rotating
 * the phone, or a keyboard that is still open, never triggers it).
 */
export function installViewportHeal(): void {
  const nav = navigator as Navigator & { standalone?: boolean }
  const isIos =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const standalone = nav.standalone === true || window.matchMedia('(display-mode: standalone)').matches
  if (!isIos || !standalone) return

  // iOS 26 lays the installed app out short of the screen (by about the
  // status bar's height, 59pt with a Dynamic Island) and leaves the rest as a
  // blank band under the bottom bar. The 100vh root in theme.css is meant to
  // make iOS grow the page; whatever it doesn't grow is measured here as
  // --vp-gap, which the app shell and the fixed layers stretch down by.
  // Portrait only (in landscape screen.height is the short side), and capped
  // so a strange reading can't throw the layout far off.
  const measureGap = () => {
    const portrait = window.innerHeight > window.innerWidth
    const gap = portrait ? Math.round(window.screen.height - window.innerHeight) : 0
    const px = gap > 0 && gap <= 120 ? gap : 0
    document.documentElement.style.setProperty('--vp-gap', `${px}px`)
  }
  measureGap()
  window.addEventListener('resize', measureGap)
  window.visualViewport?.addEventListener('resize', measureGap)

  // The tallest viewport seen per width: portrait and landscape differ.
  const tallest = new Map<number, number>()
  const remember = () => {
    const w = window.innerWidth
    tallest.set(w, Math.max(tallest.get(w) ?? 0, window.innerHeight))
  }
  remember()
  window.addEventListener('resize', remember)

  const typing = () => {
    const el = document.activeElement as HTMLElement | null
    return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
  }

  const heal = () => {
    const root = document.getElementById('root')
    if (!root || typing()) return
    const best = tallest.get(window.innerWidth) ?? 0
    if (window.innerHeight >= best - 4) return
    const scrolled = Array.from(root.querySelectorAll<HTMLElement>('*'))
      .filter((el) => el.scrollTop > 0)
      .map((el) => [el, el.scrollTop] as const)
    root.style.display = 'none'
    void root.offsetHeight // the forced reflow that makes WebKit re-measure
    root.style.display = ''
    for (const [el, top] of scrolled) el.scrollTop = top
  }

  // After the keyboard has had time to close: once early, and once more after
  // its slide-down animation in case the first was too soon.
  const schedule = () => {
    window.setTimeout(heal, 140)
    window.setTimeout(heal, 600)
  }
  document.addEventListener('focusout', (e) => {
    const t = e.target as HTMLElement | null
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) schedule()
  })
  // Coming back to the app can leave it in the shrunk state as well.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') schedule()
  })
}
