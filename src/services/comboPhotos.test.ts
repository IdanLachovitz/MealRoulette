import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, TABLE_MAP } from '../db/db'
import { keepComboPhoto, KEPT_COMBO_PHOTOS, readComboPhoto } from '../db/comboPhotos'
import type { PlateFood } from '../engine/comboPhoto'
import { COMBOS_IN_MEMORY, comboPhotoStore, RETRY_AFTER_MS } from './comboPhotos'
import type { DrawnCombo } from './comboPhotos'

const meal = (...names: string[]): PlateFood[] =>
  names.map((name, i) => ({ type: (['protein', 'carb', 'veg'] as const)[i], name, ingredients: [] }))

/** Long enough for everything that is under way to finish. */
const settle = () => new Promise<void>((r) => setTimeout(r, 0))
/** A moment, shorter than that. */
const moment = async () => {
  for (let i = 0; i < 40; i++) await Promise.resolve()
}

/** A phone whose drawing says which foods and theme it is of. `homemade` foods have no picture until `arrive`. */
function phone(kept = new Map<string, DrawnCombo<string>>()) {
  const homemade = new Set<string>()
  const drawings: string[] = []
  const open = new Set<string>()
  let clock = 0
  let drawing = 0
  let most = 0
  let landed: (() => void)[] = []
  const store = comboPhotoStore<string>({
    read: async (key) => kept.get(key),
    keep: async (key, drawn) => void kept.set(key, drawn),
    draw: async (foods, show) => {
      drawings.push(foods.map((f) => f.name).join('+'))
      most = Math.max(most, ++drawing)
      const now = () => {
        const on = foods.filter((f) => !homemade.has(f.name)).map((f) => f.name)
        return on.length ? { light: `light ${on.join('+')}`, dark: `dark ${on.join('+')}`, foods: on } : null
      }
      await moment()
      const missing = foods.some((f) => homemade.has(f.name))
      drawing--
      show(now(), !missing)
      if (!missing) return
      await new Promise<void>((r) => landed.push(r))
      show(now(), true)
    },
    open: async (picture) => {
      open.add(picture)
      return picture
    },
    close: (url) => void open.delete(url),
    now: () => clock,
  })
  return {
    store,
    kept,
    homemade,
    drawings,
    open,
    mostAtOnce: () => most,
    wait: (ms: number) => (clock += ms),
    arrive: async (...names: string[]) => {
      names.forEach((n) => homemade.delete(n))
      landed.forEach((r) => r())
      landed = []
      await settle()
    },
  }
}

describe('pictures of roulette meals', () => {
  it('are drawn once, for both themes, however often they are asked for', async () => {
    const { store, drawings } = phone()
    expect(store.get(meal('שניצל', 'פירה'))).toEqual({ state: 'waiting' })
    store.get(meal('שניצל', 'פירה'))
    await settle()
    expect(store.get(meal('שניצל', 'פירה'))).toEqual({ state: 'ready', light: 'light שניצל+פירה', dark: 'dark שניצל+פירה' })
    await settle()
    expect(drawings).toEqual(['שניצל+פירה'])
  })

  it('come from the phone after the app was closed, without drawing', async () => {
    const before = phone()
    before.store.get(meal('סלמון'))
    await settle()
    const after = phone(before.kept)
    after.store.get(meal('סלמון'))
    await settle()
    expect(after.store.get(meal('סלמון')).state).toBe('ready')
    expect(after.drawings).toEqual([])
  })

  it('change when a part does', async () => {
    const { store } = phone()
    store.get(meal('שניצל', 'פירה'))
    await settle()
    store.get(meal('שניצל', 'קוסקוס'))
    await settle()
    expect(store.get(meal('שניצל', 'קוסקוס'))).toMatchObject({ light: 'light שניצל+קוסקוס' })
  })

  it('show the foods there are, and the missing one once it arrives', async () => {
    const { store, homemade, arrive, kept } = phone()
    homemade.add('קציצות של סבתא')
    const foods = meal('קציצות של סבתא', 'פירה')
    store.get(foods)
    await settle()
    expect(store.get(foods)).toMatchObject({ light: 'light פירה' })
    await arrive('קציצות של סבתא')
    expect(store.get(foods)).toMatchObject({ light: 'light קציצות של סבתא+פירה' })
    expect([...kept.values()][0].foods).toHaveLength(2)
  })

  it('leave the icon when no food has a picture, until one arrives', async () => {
    const { store, homemade, arrive } = phone()
    homemade.add('קציצות של סבתא')
    const foods = meal('קציצות של סבתא')
    store.get(foods)
    await settle()
    expect(store.get(foods)).toEqual({ state: 'none' })
    await arrive('קציצות של סבתא')
    expect(store.get(foods).state).toBe('ready')
    expect(store.get([])).toEqual({ state: 'none' })
  })

  it('ask again for a food that never came: later, back online, or after the app was closed', async () => {
    const { store, homemade, arrive, drawings, wait, kept } = phone()
    homemade.add('קציצות של סבתא')
    const foods = meal('קציצות של סבתא', 'פירה')
    store.get(foods)
    await settle()
    await arrive()
    store.get(foods)
    await settle()
    expect(drawings).toHaveLength(1)
    wait(RETRY_AFTER_MS)
    store.get(foods)
    await settle()
    expect(drawings).toHaveLength(2)
    await arrive()
    store.retry()
    store.get(foods)
    await settle()
    expect(drawings).toHaveLength(3)

    const reopened = phone(kept)
    reopened.store.get(foods)
    await settle()
    expect(reopened.store.get(foods)).toMatchObject({ light: 'light קציצות של סבתא+פירה' })
  })

  it('are drawn one at a time, and a food being made online holds up no other meal', async () => {
    const { store, homemade, mostAtOnce } = phone()
    homemade.add('קציצות של סבתא')
    const meals = [meal('קציצות של סבתא', 'פירה'), meal('סלמון'), meal('קבב')]
    meals.forEach((m) => store.get(m))
    await settle()
    expect(meals.map((m) => store.get(m).state)).toEqual(['ready', 'ready', 'ready'])
    expect(mostAtOnce()).toBe(1)
  })

  it('are held in memory only so many at a time', async () => {
    const { store, open } = phone()
    for (let i = 0; i < COMBOS_IN_MEMORY + 5; i++) {
      store.get(meal(`מנה ${i}`))
      await settle()
    }
    expect(open.size).toBe(COMBOS_IN_MEMORY * 2)
    expect(open.has(`light מנה ${COMBOS_IN_MEMORY + 4}`)).toBe(true)
    expect(open.has('light מנה 0')).toBe(false)
  })
})

describe('pictures kept on the phone', () => {
  beforeEach(() => db.comboPhotos.clear())
  const blob = new Blob(['x'])

  it('are only so many, and those not looked at for longest go first', async () => {
    await db.comboPhotos.bulkPut(
      Array.from({ length: KEPT_COMBO_PHOTOS }, (_, i) => ({ key: `k${i}`, light: blob, dark: blob, foods: [], used_at: i })),
    )
    await readComboPhoto('k0')
    await keepComboPhoto({ key: 'new', light: blob, dark: blob, foods: ['פירה'] })
    expect(await db.comboPhotos.count()).toBe(KEPT_COMBO_PHOTOS)
    expect(await db.comboPhotos.get('k0')).toBeDefined()
    expect(await db.comboPhotos.get('k1')).toBeUndefined()
    expect((await readComboPhoto('new'))?.foods).toEqual(['פירה'])
  })

  it('are never synced', async () => {
    await keepComboPhoto({ key: 'k', light: blob, dark: blob, foods: [] })
    expect(await db.outbox.count()).toBe(0)
    expect(Object.values(TABLE_MAP).map((t) => t().name)).not.toContain('comboPhotos')
  })
})
