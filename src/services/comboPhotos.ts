/**
 * Hands out the pictures of roulette meals: from memory, else from this phone,
 * else drawn. Each is made once, for light and dark together, so switching the
 * theme only swaps one ready picture for another.
 *
 * What it needs from the browser (drawing, storage, picture addresses) comes in
 * from outside, so the order of things is tested without one.
 */
import { comboPhotoKey } from '../engine/comboPhoto'
import type { PlateFood } from '../engine/comboPhoto'

export interface DrawnCombo<P> {
  light: P
  dark: P
  /** The foods that are on the plate. */
  foods: string[]
}

export interface ComboPhotoDeps<P> {
  read: (key: string) => Promise<DrawnCombo<P> | undefined>
  keep: (key: string, drawn: DrawnCombo<P>) => Promise<void>
  /**
   * Draws the foods whose pictures are at hand (null: none is) and hands them
   * to `show`; again, with `done`, once the others have come or aren't coming.
   */
  draw: (foods: PlateFood[], show: (drawn: DrawnCombo<P> | null, done: boolean) => void) => Promise<void>
  /** An address an <img> can show at once, with nothing left to load or decode. */
  open: (picture: P) => Promise<string>
  close: (url: string) => void
  now?: () => number
}

/** `waiting`: nothing to show yet, not even an icon. */
export type ComboPhoto = { state: 'waiting' } | { state: 'none' } | { state: 'ready'; light: string; dark: string }

interface Entry {
  photo: ComboPhoto
  foods: string[]
  complete: boolean
  busy: boolean
  /** When its missing foods were last asked for. */
  triedAt: number
  usedAt: number
}

/** How many are held in memory: three weeks of nothing but combos. */
export const COMBOS_IN_MEMORY = 21
/** A food that couldn't be had isn't asked for again sooner than this. */
export const RETRY_AFTER_MS = 5 * 60_000

const WAITING: ComboPhoto = { state: 'waiting' }

export function comboPhotoStore<P>(deps: ComboPhotoDeps<P>) {
  const now = deps.now ?? Date.now
  const entries = new Map<string, Entry>()
  const listeners = new Set<() => void>()
  let version = 0
  let uses = 0
  /** One is drawn at a time: each takes the phone a moment. */
  let line: Promise<unknown> = Promise.resolve()

  const changed = () => {
    version++
    listeners.forEach((fn) => fn())
  }

  const put = async (entry: Entry, drawn: DrawnCombo<P>) => {
    const [light, dark] = await Promise.all([deps.open(drawn.light), deps.open(drawn.dark)])
    const old = entry.photo
    entry.photo = { state: 'ready', light, dark }
    entry.foods = drawn.foods
    changed()
    // Only after the screen has had time to move on to the new one.
    if (old.state === 'ready') setTimeout(() => [old.light, old.dark].forEach(deps.close), 5_000)
  }

  const forget = () => {
    const idle = [...entries].filter(([, e]) => !e.busy).sort((a, b) => a[1].usedAt - b[1].usedAt)
    for (const [key, e] of idle.slice(0, Math.max(0, entries.size - COMBOS_IN_MEMORY))) {
      entries.delete(key)
      if (e.photo.state === 'ready') [e.photo.light, e.photo.dark].forEach(deps.close)
    }
  }

  const drawInto = (key: string, entry: Entry, foods: PlateFood[]) =>
    new Promise<void>((finished) => {
      // The next in line waits only for what's at hand, not for a food being
      // made online. What `show` hands over is dealt with in order.
      line = line.then(
        () =>
          new Promise<void>((next) => {
            let shown: Promise<void> = Promise.resolve()
            void deps
              .draw(foods, (drawn, done) => {
                shown = shown
                  .then(async () => {
                    if (done) entry.complete = !!drawn && drawn.foods.length === foods.length
                    if (!drawn) {
                      if (entry.photo.state === 'waiting') {
                        entry.photo = { state: 'none' }
                        changed()
                      }
                    } else if (entry.photo.state !== 'ready' || drawn.foods.length > entry.foods.length) {
                      await put(entry, drawn)
                      // A phone out of space only draws it again next time.
                      await deps.keep(key, drawn).catch(() => undefined)
                    }
                  })
                  .catch(() => undefined)
                  .then(next)
              })
              .catch(() => undefined)
              .then(() => shown)
              .then(() => {
                // It failed altogether: the icon, rather than an empty card for good.
                if (entry.photo.state === 'waiting') {
                  entry.photo = { state: 'none' }
                  changed()
                }
                next()
                finished()
              })
          }),
      )
    })

  const load = async (key: string, entry: Entry, foods: PlateFood[]) => {
    entry.busy = true
    entry.triedAt = now()
    try {
      if (entry.photo.state === 'waiting') {
        const kept = await deps.read(key).catch(() => undefined)
        if (kept) {
          await put(entry, kept)
          entry.complete = kept.foods.length === foods.length
        }
      }
    } catch {
      // A kept picture that can't be opened is drawn again.
    }
    if (!entry.complete) await drawInto(key, entry, foods)
    entry.busy = false
    forget()
  }

  return {
    /** The picture as it is now; asks for it if nobody has. Safe to call while rendering: nothing is announced before it returns. */
    get(foods: PlateFood[]): ComboPhoto {
      if (foods.length === 0) return { state: 'none' }
      const key = comboPhotoKey(foods)
      let entry = entries.get(key)
      if (!entry) {
        entry = { photo: WAITING, foods: [], complete: false, busy: false, triedAt: -Infinity, usedAt: 0 }
        entries.set(key, entry)
      }
      entry.usedAt = ++uses
      if (!entry.busy && !entry.complete && now() - entry.triedAt >= RETRY_AFTER_MS) {
        const wanted = entry
        wanted.busy = true
        queueMicrotask(() => void load(key, wanted, foods))
      }
      return entry.photo
    },
    /** Back online: whatever is missing a food may be asked for again. */
    retry() {
      for (const e of entries.values()) if (!e.complete) e.triedAt = -Infinity
      changed()
    },
    subscribe(fn: () => void) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    version: () => version,
  }
}
