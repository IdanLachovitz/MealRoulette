import { afterEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error: the app's typecheck has no node types; the tests run in node.
import { readFileSync } from 'node:fs'

const css: string = readFileSync('src/styles/theme.css', 'utf8')

interface Device {
  /** The window's width. */
  width: number
  screen: [width: number, height: number]
}

/** A browser on this device: answers the media features device.ts asks about, and says when an answer changes. */
function browserOn(device: Device) {
  const listeners = new Set<() => void>()
  const has = (feature: string, value: string): boolean => {
    if (feature === 'min-width') return device.width >= parseInt(value)
    if (feature === 'min-device-aspect-ratio') {
      const [w, h] = value.split('/').map(Number)
      return device.screen[0] * h >= device.screen[1] * w
    }
    throw new Error(`unknown media feature ${feature}`)
  }
  const matches = (query: string) =>
    [...query.matchAll(/\(([\w-]+): ?([^)]+)\)/g)].every(([, feature, value]) => has(feature, value))
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return matches(query)
    },
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  }))
  const html = { dataset: {} as Record<string, string> }
  vi.stubGlobal('document', { documentElement: html })
  return {
    html,
    change: (to: Partial<Device>) => {
      Object.assign(device, to)
      listeners.forEach((fn) => fn())
    },
  }
}

/** device.ts makes its query when it loads, so each browser needs a fresh copy. */
async function layoutOn(device: Device) {
  const browser = browserOn(device)
  vi.resetModules()
  const { installDevice } = await import('./device')
  installDevice()
  return { ...browser, layout: () => browser.html.dataset.device }
}

afterEach(() => vi.unstubAllGlobals())

describe('phone or desktop', () => {
  it('is a desktop on a screen lying on its side', async () => {
    expect((await layoutOn({ width: 1536, screen: [1536, 864] })).layout()).toBe('desktop')
    // A window over half the screen may be taller than wide; the screen isn't.
    expect((await layoutOn({ width: 1280, screen: [2560, 1440] })).layout()).toBe('desktop')
  })

  it('is a phone on a screen standing up, however wide', async () => {
    expect((await layoutOn({ width: 390, screen: [390, 844] })).layout()).toBe('phone')
    expect((await layoutOn({ width: 1080, screen: [1080, 1920] })).layout()).toBe('phone')
  })

  it('is a phone where the side menu has no room: a phone on its side, a narrow window', async () => {
    expect((await layoutOn({ width: 915, screen: [915, 412] })).layout()).toBe('phone')
    expect((await layoutOn({ width: 959, screen: [1536, 864] })).layout()).toBe('phone')
  })

  it('changes as the screen is turned while the app is open', async () => {
    const { change, layout } = await layoutOn({ width: 1920, screen: [1920, 1080] })
    change({ width: 1080, screen: [1080, 1920] })
    expect(layout()).toBe('phone')
    change({ width: 1920, screen: [1920, 1080] })
    expect(layout()).toBe('desktop')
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
