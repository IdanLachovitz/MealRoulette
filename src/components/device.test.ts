import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error: the app's typecheck has no node types; the tests run in node.
import { readFileSync } from 'node:fs'

const css: string = readFileSync('src/styles/theme.css', 'utf8')

type Size = [width: number, height: number]

/** device.ts measures when it loads, so each device needs a fresh copy. */
async function layoutOn(size: Size, screenSize: Size = size) {
  const screen = Object.assign(new EventTarget(), { width: 0, height: 0, orientation: new EventTarget() })
  const window = Object.assign(new EventTarget(), {
    innerWidth: 0,
    innerHeight: 0,
    screen,
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  })
  const setWindow = ([w, h]: Size) => Object.assign(window, { innerWidth: w, innerHeight: h })
  const setScreen = ([w, h]: Size) => Object.assign(screen, { width: w, height: h })
  setWindow(size)
  setScreen(screenSize)
  const html = { dataset: {} as Record<string, string> }
  vi.stubGlobal('window', window)
  vi.stubGlobal('document', { documentElement: html })
  vi.resetModules()
  const { installDevice, isDesktop } = await import('./device')
  installDevice()
  return {
    setScreen,
    resize: (to: Size) => {
      setWindow(to)
      window.dispatchEvent(new Event('resize'))
    },
    turn: () => screen.orientation.dispatchEvent(new Event('change')),
    layout: () => {
      expect(html.dataset.device).toBe(isDesktop() ? 'desktop' : 'phone')
      return html.dataset.device
    },
  }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('phone or desktop', () => {
  it('is a desktop on a screen lying on its side', async () => {
    expect((await layoutOn([1536, 730], [1536, 864])).layout()).toBe('desktop')
    // A window over half the screen may be taller than wide; the screen isn't.
    expect((await layoutOn([1280, 1350], [2560, 1440])).layout()).toBe('desktop')
  })

  it('is a phone on a screen standing up, however wide', async () => {
    expect((await layoutOn([390, 844])).layout()).toBe('phone')
    expect((await layoutOn([1080, 1800], [1080, 1920])).layout()).toBe('phone')
  })

  it('is a desktop on a phone turned on its side, and a phone again upright', async () => {
    const d = await layoutOn([412, 915])
    expect(d.layout()).toBe('phone')
    d.resize([915, 412])
    d.setScreen([915, 412])
    expect(d.layout()).toBe('desktop')
    d.resize([412, 915])
    expect(d.layout()).toBe('phone')
    // An iPhone reports its screen standing up either way; the smallest is 568 wide on its side.
    expect((await layoutOn([844, 390], [390, 844])).layout()).toBe('desktop')
    expect((await layoutOn([568, 320], [320, 568])).layout()).toBe('desktop')
  })

  it('stays a phone when the keyboard takes most of an upright phone', async () => {
    expect((await layoutOn([412, 380], [412, 915])).layout()).toBe('phone')
  })

  it('is a phone where the side menu has no room: a narrow window', async () => {
    expect((await layoutOn([959, 730], [1536, 864])).layout()).toBe('phone')
  })

  it('comes back when turned upright and back, with the screen reported after the window', async () => {
    for (const [side, up] of [[[1536, 864], [864, 1536]], [[1920, 1080], [1080, 1920]]] as [Size, Size][]) {
      const d = await layoutOn(side)
      for (let i = 0; i < 2; i++) {
        d.resize(up)
        d.setScreen(up) // Nothing says so.
        vi.advanceTimersByTime(2000)
        expect(d.layout()).toBe('phone')
        d.resize(side)
        expect(d.layout()).toBe('desktop')
        d.setScreen(side)
        vi.advanceTimersByTime(2000)
        expect(d.layout()).toBe('desktop')
      }
    }
  })

  it('looks again when the window gets its size late, too', async () => {
    const d = await layoutOn([864, 1400], [864, 1536])
    d.setScreen([1536, 864])
    d.turn()
    expect(d.layout()).toBe('phone')
    d.resize([1536, 730])
    expect(d.layout()).toBe('desktop')
  })
})

/** Anything else (display, opacity, visibility, a size…) could be what shows a button. */
const DECORATION = ['background', 'background-color', 'color', 'border-color', 'box-shadow', 'filter', 'transform']
/** Rules that go further, each checked by hand: the chip's ✕ is plain to see without hovering too (opacity 0.55). */
const CHECKED = ['.chip__remove:hover']

describe('hovering', () => {
  it('only ever decorates, so touch misses nothing', () => {
    const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]*:hover[^{}]*)\{([^{}]*)\}/g)]
    expect(rules.length).toBeGreaterThan(5)
    for (const [, selector, body] of rules) {
      if (CHECKED.includes(selector.trim())) continue
      const changed = body.split(';').map((d) => d.split(':')[0].trim()).filter(Boolean)
      for (const property of changed) {
        expect(DECORATION, `${selector.trim()} { ${property} }`).toContain(property)
      }
    }
  })
})
