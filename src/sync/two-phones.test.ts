import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, getMeta, setMeta } from '../db/db'
import { alive, save, UNTOUCHED } from '../db/repo'
import { blankDish } from '../db/seed'
import {
  assignToDay, deleteSession, ensureWeekPlan, listRulesKey, loadWeek, markCooked, repairWeeks, runPlanningWizard,
  setCoversDays, snapshotWeek, undoSince,
} from '../services/week'
import { DEFAULT_SETTINGS } from '../types'
import type { CookSession, DaySlot, Dish, Synced } from '../types'
import { FakeServer } from './fakeServer'
import { pull, push, reconcile, resetWatermarks } from './sync'

/**
 * Two phones planning the same week. There's one database in a test, so each
 * phone's contents are swapped in while it's that phone's turn.
 */
const HOME = '11111111-1111-4111-8111-111111111111'
const WEEK = '2026-12-20'
const WED = '2026-12-23'
const THU = '2026-12-24'
const FRI = '2026-12-25'
const S = DEFAULT_SETTINGS

const dishes: Dish[] = Array.from({ length: 8 }, (_, i) => ({
  ...blankDish(HOME, `מנה ${i}`, 30),
  id: `dish-${i}`,
  max_cover_days: 1,
  ingredients: [{ name: 'בצל', quantity: 100, unit: 'גרם', is_scalable: true, aisle: 'ירקות' }],
}))
const draft = (i: number) => ({ source_type: 'dish' as const, dish_id: `dish-${i}`, minutes: 30 })

type Phone = Map<string, { rows: unknown[] }>
let server: FakeServer
let phones: Record<'A' | 'B', Phone>
let holding: 'A' | 'B' = 'A'

async function use(name: 'A' | 'B') {
  if (name === holding) return
  const current: Phone = new Map()
  for (const t of db.tables) current.set(t.name, { rows: await t.toArray() })
  phones[holding] = current
  for (const t of db.tables) {
    await t.clear()
    const rows = phones[name].get(t.name)?.rows ?? []
    if (rows.length) await t.bulkPut(rows as never[])
  }
  holding = name
}
/** What runSync does, without the browser around it. */
async function sync(name: 'A' | 'B') {
  await use(name)
  for (let round = 0; round < 2; round++) {
    await push(server.client(), HOME)
    await pull(server.client(), HOME)
    await repairWeeks(HOME, WED)
  }
  await push(server.client(), HOME)
}
const week = async () => {
  const plan = await ensureWeekPlan(HOME, WEEK, S)
  const { sessions, days } = await loadWeek(plan.id)
  const items = alive(await db.shoppingItems.where('week_plan_id').equals(plan.id).toArray())
  return {
    cooks: sessions.map((s) => `${s.cook_date} ${s.dish_id}`).sort(),
    days: days.map((d) => `${d.date} ${d.role}`),
    list: items.map((i) => i.quantity_text),
  }
}
const plan = () => ensureWeekPlan(HOME, WEEK, S)

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  await resetWatermarks(HOME)
  await db.dishes.bulkPut(dishes)
  const contents: Phone = new Map()
  for (const t of db.tables) contents.set(t.name, { rows: await t.toArray() })
  phones = { A: contents, B: contents }
  holding = 'A'
  server = new FakeServer()
})

describe('both phones plan before hearing from each other', () => {
  it('ends with both cooks, and shopping for both, on both phones', async () => {
    await assignToDay(HOME, await plan(), WED, draft(1), S)
    await use('B')
    await assignToDay(HOME, await plan(), FRI, draft(2), S)
    for (const p of ['A', 'B', 'A', 'B'] as const) await sync(p)
    const onB = await week()
    await use('A')
    expect(await week()).toEqual(onB)
    expect(onB.cooks).toEqual([`${WED} dish-1`, `${FRI} dish-2`])
    expect(onB.list).toEqual(['200 גרם'])
  })

  it('keeps one cook when both picked the same day, and buys for one', async () => {
    await assignToDay(HOME, await plan(), WED, draft(1), S)
    await use('B')
    await new Promise((r) => setTimeout(r, 5))
    await assignToDay(HOME, await plan(), WED, draft(2), S)
    for (const p of ['A', 'B', 'A', 'B'] as const) await sync(p)
    const onB = await week()
    await use('A')
    expect(await week()).toEqual(onB)
    expect(onB.cooks).toEqual([`${WED} dish-2`])
    expect(onB.list).toEqual(['100 גרם'])
  })

  it('settles: once in step, syncing again sends nothing', async () => {
    await assignToDay(HOME, await plan(), WED, draft(1), S)
    await use('B')
    await assignToDay(HOME, await plan(), WED, draft(2), S)
    for (const p of ['A', 'B', 'A', 'B', 'A', 'B'] as const) await sync(p)
    let writes = 0
    server.beforeUpsert = () => void writes++
    await sync('A')
    await sync('B')
    expect(writes).toBe(0)
  })
})

describe('a week planned on the other phone', () => {
  it('has all seven days, even when the empty ones are behind the watermark', async () => {
    await runPlanningWizard(HOME, await plan(), { cook_days_count: 2, include_leftovers: false, max_prep_time: null }, S, 3, WEEK)
    await sync('A')
    await use('B')
    await setMeta('sync_watermarks', { ...(await getMeta('sync_watermarks', {})), day_slots: '2026-01-01T00:00:00Z' })
    await pull(server.client(), HOME)
    expect((await week()).days).toHaveLength(7)
  })

  it('does not take a day for empty while its cook is still on the way', async () => {
    const cook = await assignToDay(HOME, await plan(), WED, draft(1), S)
    await db.cookSessions.delete(cook.id)
    await repairWeeks(HOME, WED)
    expect((await loadWeek((await plan()).id)).days.find((d) => d.date === WED)).toMatchObject({ role: 'cook', cook_session_id: cook.id })
  })
})

describe('a ticked line whose amount changes', () => {
  /** Both phones have run the cleanup, the line is ticked, and both know it. */
  async function ticked(): Promise<CookSession> {
    for (const p of ['B', 'A'] as const) {
      await use(p)
      await setMeta(listRulesKey(HOME), true)
    }
    const cook = await assignToDay(HOME, await plan(), WED, draft(1), S)
    const [line] = alive(await db.shoppingItems.toArray())
    await save('shopping_items', { ...line, is_checked: true })
    await sync('A')
    await sync('B')
    await use('A')
    return cook
  }
  const line = async () => alive(await db.shoppingItems.toArray()).map((i) => [i.quantity_text, i.is_checked])
  const onBoth = async () => {
    for (const p of ['A', 'B', 'A', 'B'] as const) await sync(p)
    const onB = await line()
    await use('A')
    expect(await line()).toEqual(onB)
    return onB
  }
  const covers = async (cook: CookSession, days: number) =>
    setCoversDays((await db.cookSessions.get(cook.id))!, days, S)

  it('is unticked on both when more is needed, and ticked again when that is undone', async () => {
    const cook = await ticked()
    expect(await onBoth()).toEqual([['100 גרם', true]])
    await covers(cook, 2)
    expect(await onBoth()).toEqual([['200 גרם', false]])
    await covers(cook, 1)
    expect(await onBoth()).toEqual([['100 גרם', true]])
  })

  it('comes back ticked on both, even if the other phone hears of the cook before the line', async () => {
    const cook = await ticked()
    await covers(cook, 2)
    await onBoth()
    await covers(cook, 1)
    // Only the cook has arrived when B works the list out by itself.
    const undone = (await db.cookSessions.get(cook.id))!
    await use('B')
    await new Promise((r) => setTimeout(r, 5))
    await db.cookSessions.put(undone)
    await repairWeeks(HOME, WED)
    await push(server.client(), HOME)
    await use('A')
    expect(await onBoth()).toEqual([['100 גרם', true]])
  })

  it('is the same on both when the other phone takes the days back', async () => {
    const cook = await ticked()
    await covers(cook, 2)
    await onBoth()
    await use('B')
    await covers(cook, 1)
    // B only ever heard that it isn't bought, so it's left to tick by hand.
    expect(await onBoth()).toEqual([['100 גרם', false]])
  })

  it('is unticked on both when the other phone ticked it before hearing that more is needed', async () => {
    const cook = await ticked()
    const [mine] = alive(await db.shoppingItems.toArray())
    await save('shopping_items', { ...mine, is_checked: false })
    await onBoth()
    await covers(cook, 2)
    await use('B')
    await new Promise((r) => setTimeout(r, 5))
    const [theirs] = alive(await db.shoppingItems.toArray())
    await save('shopping_items', { ...theirs, is_checked: true })
    await use('A')
    expect(await onBoth()).toEqual([['200 גרם', false]])
  })
})

describe('undo', () => {
  it("doesn't take back what the other phone did meanwhile", async () => {
    const p = await plan()
    const kept = await assignToDay(HOME, p, WED, draft(1), S)
    const before = await snapshotWeek(p.id)
    const mine = await assignToDay(HOME, p, THU, draft(2), S)
    const undo = await undoSince(before)
    // Arrives while the button is showing.
    await markCooked(HOME, kept, true)
    const theirs = await assignToDay(HOME, p, FRI, draft(3), S)
    await undo()
    const { sessions } = await loadWeek(p.id)
    expect(sessions.map((s) => s.id).sort()).toEqual([kept.id, theirs.id].sort())
    expect(sessions.find((s) => s.id === kept.id)!.is_cooked).toBe(true)
    expect(alive(await db.cookHistory.toArray())).toHaveLength(1)
    expect((await week()).list).toEqual(['200 גרם'])
    expect((await db.cookSessions.get(mine.id))!.deleted_at).toBeTruthy()
  })

  it('leaves a dish it added once the other phone has marked it cooked', async () => {
    const p = await plan()
    const before = await snapshotWeek(p.id)
    const mine = await assignToDay(HOME, p, THU, draft(2), S)
    const undo = await undoSince(before)
    await new Promise((r) => setTimeout(r, 5))
    await markCooked(HOME, mine, true)
    await undo()
    expect((await db.cookSessions.get(mine.id))!).toMatchObject({ deleted_at: null, is_cooked: true })
    expect((await week()).days).toContain(`${THU} cook`)
    expect((await week()).list).toEqual(['100 גרם'])
  })

  it('still works after the change has been to the server and back', async () => {
    const p = await plan()
    const before = await snapshotWeek(p.id)
    await assignToDay(HOME, p, THU, draft(2), S)
    const undo = await undoSince(before)
    await sync('A')
    await undo()
    expect((await week()).cooks).toEqual([])
    expect((await week()).list).toEqual([])
  })
})

describe('locks and gaps', () => {
  it('hears about an unlock and a delete made on the other phone', async () => {
    const cook = await assignToDay(HOME, await plan(), WED, draft(1), S)
    await save('cook_sessions', { ...cook, is_locked: true })
    await sync('A')
    await sync('B')
    const there = (await db.cookSessions.get(cook.id)) as CookSession
    expect(there.is_locked).toBe(true)
    await deleteSession({ ...there, is_locked: false }, S)
    await sync('B')
    await sync('A')
    expect((await week()).cooks).toEqual([])
  })

  it("never puts an automatic row over an edit that landed a moment earlier", async () => {
    const p = await plan()
    const day = (await loadWeek(p.id)).days[3]
    const edited = { ...day, role: 'none', updated_at: '2026-12-20T10:00:00Z' } as DaySlot
    server.beforeUpsert = (t) => {
      if (t === 'day_slots') server.table(t).set(day.id, edited)
    }
    expect(day.updated_at).toBe(UNTOUCHED)
    await push(server.client(), HOME)
    expect(server.table('day_slots').get(day.id)).toMatchObject({ role: 'none' })
  })

  it('sends again what is newer here than on the server', async () => {
    const mine = { ...dishes[1], name: 'חדש', updated_at: '2026-12-20T12:00:00Z' }
    await db.dishes.put(mine)
    server.table('dishes').set(mine.id, { ...mine, name: 'ישן', updated_at: '2026-12-20T10:00:00Z' } as Synced)
    await reconcile(server.client(), HOME)
    await push(server.client(), HOME)
    expect(server.table('dishes').get(mine.id)).toMatchObject({ name: 'חדש' })
  })
})
