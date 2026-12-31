import { afterEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error: the app's typecheck has no node types; the tests run in node.
import { readFileSync } from 'node:fs'

const css: string = readFileSync('src/styles/theme.css', 'utf8')

interface Device {
  width: number
  /** The main pointer first, as the browser reports it. */
  pointers: ('mouse' | 'touch')[]
}

/** A browser on this device: answers the media features device.ts may ask about, and says when an answer changes. */
function browserOn(device: Device) {
  const listeners = new Set<() => void>()
  const has = (feature: string, value: string): boolean => {
    const from = feature.startsWith('any-') ? device.pointers : device.pointers.slice(0, 1)
    if (feature === 'min-width') return device.width >= parseInt(value)
    if (feature.endsWith('hover')) return value === 'hover' && from.includes('mouse')
    if (feature.endsWith('pointer')) return from.includes(value === 'fine' ? 'mouse' : 'touch')
    throw new Error(`unknown media feature ${feature}`)
  }
  const matches = (query: string) =>
    [...query.matchAll(/\(([\w-]+): ?(\w+)\)/g)].every(([, feature, value]) => has(feature, value))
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
  it('is a desktop in a wide window with a mouse, whichever pointer is the main one', async () => {
    expect((await layoutOn({ width: 1280, pointers: ['mouse'] })).layout()).toBe('desktop')
    expect((await layoutOn({ width: 1280, pointers: ['mouse', 'touch'] })).layout()).toBe('desktop')
    expect((await layoutOn({ width: 1280, pointers: ['touch', 'mouse'] })).layout()).toBe('desktop')
    expect((await layoutOn({ width: 960, pointers: ['touch', 'mouse'] })).layout()).toBe('desktop')
  })

  it('is a phone in a narrow window, or with nothing but touch', async () => {
    expect((await layoutOn({ width: 959, pointers: ['mouse'] })).layout()).toBe('phone')
    expect((await layoutOn({ width: 390, pointers: ['touch'] })).layout()).toBe('phone')
    expect((await layoutOn({ width: 1366, pointers: ['touch'] })).layout()).toBe('phone')
  })

  it('follows the window and the mouse while the app is open', async () => {
    const { change, layout } = await layoutOn({ width: 1280, pointers: ['touch'] })
    change({ pointers: ['touch', 'mouse'] })
    expect(layout()).toBe('desktop')
    change({ width: 700 })
    expect(layout()).toBe('phone')
    change({ width: 1280 })
    expect(layout()).toBe('desktop')
    change({ pointers: ['touch'] })
    expect(layout()).toBe('phone')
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
