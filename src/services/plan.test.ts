import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, setMeta } from '../db/db'
import { alive, save } from '../db/repo'
import { blankDish } from '../db/seed'
import {
  applyDinersChange, assignToDay, deleteDish, ensureWeekPlan, loadWeek, markCooked, regenerateShoppingList,
  applyFixedServings, fixOldServings, repairWeeks, runPlanningWizard, sessionDiners, stepSessionDiners, setDayRole, setSessionDiners,
  listRulesKey, setCoversDays, snapshotWeek, undoSince,
} from './week'
import { startOfWeek, toISODate } from '../engine/dates'
import { DEFAULT_SETTINGS } from '../types'
import type { Dish, PlanningParams } from '../types'

const HOME = '11111111-1111-4111-8111-111111111111'
const WEEK = '2026-12-20' // a Sunday
const WEDNESDAY = '2026-12-23'
const S = DEFAULT_SETTINGS
const PARAMS: PlanningParams = { cook_days_count: 2, include_leftovers: true, max_prep_time: null }

const dishes: Dish[] = Array.from({ length: 12 }, (_, i) => ({
  ...blankDish(HOME, `מנה ${i}`, 30),
  id: `dish-${i}`,
  max_cover_days: 4,
  ingredients: [{ name: `מצרך ${i}`, quantity: 100, unit: 'גרם', is_scalable: true, aisle: 'אחר' }],
}))
const draft = (i: number) => ({ source_type: 'dish' as const, dish_id: `dish-${i}`, minutes: 30 })
const items = async (planId: string) =>
  alive(await db.shoppingItems.where('week_plan_id').equals(planId).toArray())

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  await db.dishes.bulkPut(dishes)
})

describe('ensureWeekPlan', () => {
  it('makes one plan when two screens ask at once', async () => {
    const [a, b] = await Promise.all([ensureWeekPlan(HOME, WEEK, S), ensureWeekPlan(HOME, WEEK, S)])
    expect(a.id).toBe(b.id)
    expect(await db.weekPlans.count()).toBe(1)
    expect(await db.daySlots.count()).toBe(7)
    expect(a.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  it('folds copies of a week into one, whichever has the cooking', async () => {
    const stable = await ensureWeekPlan(HOME, WEEK, S)
    const copy = { ...stable, id: '00000000-old-copy' }
    await save('week_plans', copy)
    const cook = await assignToDay(HOME, copy, WEDNESDAY, draft(1), S)
    expect((await ensureWeekPlan(HOME, WEEK, S)).id).toBe(stable.id)
    await repairWeeks(HOME, WEDNESDAY)
    const { sessions, days } = await loadWeek(stable.id)
    expect(sessions.map((s) => s.id)).toEqual([cook.id])
    expect(days.find((d) => d.date === WEDNESDAY)).toMatchObject({ role: 'cook', cook_session_id: cook.id })
    expect(await items(stable.id)).toHaveLength(1)
    expect((await db.weekPlans.get(copy.id))!.deleted_at).toBeTruthy()
  })
})

describe('planning in the middle of the week', () => {
  it('only cooks on days still ahead, and keeps what was already cooked', async () => {
    const plan = await ensureWeekPlan(HOME, WEEK, S)
    const monday = await assignToDay(HOME, plan, '2026-12-21', draft(1), S, 3)
    await markCooked(HOME, monday, true)
    for (let seed = 1; seed <= 6; seed++) {
      await runPlanningWizard(HOME, plan, PARAMS, S, seed, WEDNESDAY)
      const { sessions, days } = await loadWeek(plan.id)
      expect(sessions.some((s) => s.id === monday.id && s.is_cooked)).toBe(true)
      const fresh = sessions.filter((s) => s.id !== monday.id)
      expect(fresh).toHaveLength(2)
      // Wednesday is Monday's leftovers, so new cooking starts on Thursday.
      expect(fresh.every((s) => s.cook_date > WEDNESDAY)).toBe(true)
      expect(days.find((d) => d.date === WEDNESDAY)).toMatchObject({ role: 'leftovers', cook_session_id: monday.id })
      expect(days.find((d) => d.date === WEEK)!.role).toBe('empty')
    }
  })
})

describe("a locked dish's leftovers", () => {
  it("stay on their days through every re-plan, and go once it's unlocked", async () => {
    const plan = await ensureWeekPlan(HOME, WEEK, S)
    const made = await assignToDay(HOME, plan, WEDNESDAY, draft(1), S, 2)
    const locked = await save('cook_sessions', { ...made, is_locked: true })
    const thursday = async () => (await loadWeek(plan.id)).days.find((d) => d.date === '2026-12-24')!
    for (let seed = 1; seed <= 6; seed++) {
      await runPlanningWizard(HOME, plan, { ...PARAMS, cook_days_count: 3 }, S, seed, WEDNESDAY)
      const { sessions } = await loadWeek(plan.id)
      expect(sessions.map((s) => s.id)).toContain(made.id)
      expect(sessions).toHaveLength(3)
      expect(await thursday()).toMatchObject({ role: 'leftovers', cook_session_id: made.id })
    }
    await save('cook_sessions', { ...locked, is_locked: false })
    await runPlanningWizard(HOME, plan, { ...PARAMS, cook_days_count: 4 }, S, 7, WEDNESDAY)
    expect((await thursday()).cook_session_id).not.toBe(made.id)
  })

  it("keep a day they were dragged to, past another cook", async () => {
    const plan = await ensureWeekPlan(HOME, WEEK, S)
    const made = await assignToDay(HOME, plan, WEDNESDAY, draft(1), S, 2)
    await save('cook_sessions', { ...made, is_locked: true, covered_dates: ['2026-12-25'] })
    // Thursday's dish is enough for two days, and has to pass over Friday.
    const other = await assignToDay(HOME, plan, '2026-12-24', draft(2), S, 2)
    const { days } = await loadWeek(plan.id)
    const feeds = (date: string) => days.find((d) => d.date === date)!.cook_session_id
    expect(feeds('2026-12-25')).toBe(made.id)
    expect(feeds('2026-12-26')).toBe(other.id)
  })
})

describe('undo', () => {
  it('puts back the week, the list and its ticks after a re-plan', async () => {
    const plan = await ensureWeekPlan(HOME, WEEK, S)
    await assignToDay(HOME, plan, '2026-12-24', draft(1), S, 2)
    const [bought] = await items(plan.id)
    await save('shopping_items', { ...bought, is_checked: true })
    const view = async () => {
      const { sessions, days } = await loadWeek(plan.id)
      return {
        sessions: sessions.map((x) => [x.id, x.cook_date, x.dish_id]),
        days: days.map((d) => [d.date, d.role, d.cook_session_id]),
        items: (await items(plan.id)).map((i) => [i.name, i.quantity_text, i.is_checked]).sort(),
      }
    }
    const before = await view()

    const { undo, made } = await runPlanningWizard(HOME, plan, PARAMS, S, 7, WEDNESDAY)
    expect(made).toBe(2)
    expect(await view()).not.toEqual(before)
    await undo()

    expect(await view()).toEqual(before)
    expect((await items(plan.id))[0].is_checked).toBe(true)
  })

  it('leaves the week alone when no dish fits, instead of clearing it', async () => {
    const plan = await ensureWeekPlan(HOME, WEEK, S)
    const planned = await assignToDay(HOME, plan, '2026-12-24', draft(1), S, 2)
    const result = await runPlanningWizard(HOME, plan, { ...PARAMS, max_prep_time: 10 }, S, 7, WEDNESDAY)
    expect(result.made).toBe(0)
    expect(result.notices.map((n) => n.code)).toEqual(['empty_pool'])
    expect((await loadWeek(plan.id)).sessions.map((s) => s.id)).toEqual([planned.id])
    expect(await items(plan.id)).toHaveLength(1)
  })
})

describe('replacing and deleting', () => {
  it('keeps one cook on a day, also over a locked one', async () => {
    const plan = await ensureWeekPlan(HOME, WEEK, S)
    const first = await assignToDay(HOME, plan, WEDNESDAY, draft(1), S)
    await save('cook_sessions', { ...first, is_locked: true })
    const second = await assignToDay(HOME, plan, WEDNESDAY, draft(2), S)
    expect((await loadWeek(plan.id)).sessions.map((s) => s.id)).toEqual([second.id])
  })

  it('empties the cooks of a deleted dish, and undo brings everything back', async () => {
    const today = toISODate(new Date())
    const plan = await ensureWeekPlan(HOME, startOfWeek(today, S.week_starts_on), S)
    const s = await assignToDay(HOME, plan, today, draft(1), S)
    const undo = await deleteDish(dishes[1], S)
    expect((await db.cookSessions.get(s.id))!.dish_id).toBeNull()
    expect(await items(plan.id)).toHaveLength(0)
    await undo()
    expect((await db.cookSessions.get(s.id))!.dish_id).toBe('dish-1')
    expect((await db.dishes.get('dish-1'))!.deleted_at).toBeNull()
    expect(await items(plan.id)).toHaveLength(1)
  })
})

describe('setDayRole', () => {
  it('takes the cook off a day marked "not cooking", with its leftovers and shopping', async () => {
    const plan = await ensureWeekPlan(HOME, WEEK, S)
    await assignToDay(HOME, plan, WEDNESDAY, draft(1), S, 2)
    const day = (await loadWeek(plan.id)).days.find((d) => d.date === WEDNESDAY)!
    await setDayRole(day, 'none')
    const { days, sessions } = await loadWeek(plan.id)
    expect(sessions).toHaveLength(0)
    expect(days.find((d) => d.date === WEDNESDAY)!.role).toBe('none')
    expect(days.find((d) => d.date === '2026-12-24')!.role).toBe('empty')
    expect(await items(plan.id)).toHaveLength(0)
  })
})

describe('how many people', () => {
  it('scales one cook for guests, and its shopping with it', async () => {
    const plan = await ensureWeekPlan(HOME, WEEK, S)
    // All four days of the dish, which is what its amounts are for.
    const s = await assignToDay(HOME, plan, WEEK, draft(1), S, 4)
    expect((await items(plan.id))[0].quantity_text).toBe('100 גרם')
    await setSessionDiners(s, 6, S)
    expect((await items(plan.id))[0].quantity_text).toBe('300 גרם')
  })

  it('moves planned cooks to a new household number, but not the one with guests', async () => {
    const plan = await ensureWeekPlan(HOME, WEEK, S)
    const usual = await assignToDay(HOME, plan, WEDNESDAY, draft(1), S)
    const guests = await assignToDay(HOME, plan, '2026-12-25', draft(2), S)
    await setSessionDiners(guests, 6, S)
    await applyDinersChange(HOME, 2, 4, WEDNESDAY)
    const next = { ...S, default_diners: 4 }
    expect(sessionDiners((await db.cookSessions.get(usual.id))!, next)).toBe(4)
    expect(sessionDiners((await db.cookSessions.get(guests.id))!, next)).toBe(6)
  })
})

describe('servings that went out of date', () => {
  it('corrects a cook from before the household number changed, once, and no guests', async () => {
    const plan = await ensureWeekPlan(HOME, WEEK, S)
    const old = await assignToDay(HOME, plan, WEDNESDAY, draft(1), S)
    const guests = await assignToDay(HOME, plan, '2026-12-25', draft(2), S)
    await db.cookSessions.put({ ...old, servings: 1, updated_at: '2026-12-01T10:00:00Z' })
    await db.cookSessions.put({ ...guests, servings: 9, updated_at: '2027-01-01T10:00:00Z' })
    await fixOldServings(HOME, WEDNESDAY)
    expect((await db.cookSessions.get(old.id))!.servings).toBe(S.default_diners)
    expect((await db.cookSessions.get(guests.id))!.servings).toBe(9)
  })

  it('shortens a cook longer than the server accepts, deleted ones too', async () => {
    const plan = await ensureWeekPlan(HOME, WEEK, S)
    const long = await assignToDay(HOME, plan, WEEK, draft(1), S, 6)
    await db.cookSessions.put({ ...long, id: 'gone', deleted_at: '2026-12-01T10:00:00Z' })
    await fixOldServings(HOME, WEDNESDAY)
    expect(await db.cookSessions.get(long.id)).toMatchObject({ covers_days: 4, servings: 4 * S.default_diners })
    expect(await db.cookSessions.get('gone')).toMatchObject({ covers_days: 4, deleted_at: '2026-12-01T10:00:00Z' })
    const { days } = await loadWeek(plan.id)
    expect(days.filter((d) => d.role !== 'empty')).toHaveLength(4)
  })

  it('goes back to the household number when a fixed amount is cleared', async () => {
    const today = toISODate(new Date())
    await db.dishes.put({ ...dishes[1], fixed_servings: 8 })
    const plan = await ensureWeekPlan(HOME, startOfWeek(today, S.week_starts_on), S)
    const s = await assignToDay(HOME, plan, today, draft(1), S)
    expect(s.servings).toBe(8)
    await db.dishes.put({ ...dishes[1], fixed_servings: null })
    await applyFixedServings('dish-1', HOME, S)
    expect((await db.cookSessions.get(s.id))!.servings).toBe(S.default_diners)
  })

  it('counts two quick taps on the guests button as two', async () => {
    const plan = await ensureWeekPlan(HOME, WEEK, S)
    const s = await assignToDay(HOME, plan, WEDNESDAY, draft(1), S)
    await Promise.all([stepSessionDiners(s.id, 1, S), stepSessionDiners(s.id, 1, S)])
    expect((await db.cookSessions.get(s.id))!.servings).toBe(S.default_diners + 2)
  })
})

describe('a ticked line', () => {
  const chicken = {
    ...blankDish(HOME, 'עוף', 30),
    id: 'chicken',
    ingredients: [{ name: 'עוף', quantity: 300, unit: 'גרם' as const, is_scalable: true, aisle: 'בשר ודגים' as const }],
  }
  const cook = { source_type: 'dish' as const, dish_id: 'chicken', minutes: 30 }
  let planId = ''
  const line = async () => (await items(planId)).map((i) => [i.quantity_text, i.is_checked])
  const tick = async (is_checked: boolean) => {
    const [item] = await items(planId)
    await save('shopping_items', { ...item, is_checked })
  }
  const start = async (days = 1) => {
    await setMeta(listRulesKey(HOME), true)
    await db.dishes.put(chicken)
    const plan = await ensureWeekPlan(HOME, WEEK, S)
    planId = plan.id
    const session = await assignToDay(HOME, plan, WEEK, cook, S, days)
    await tick(true)
    const covers = async (n: number) => setCoversDays((await db.cookSessions.get(session.id))!, n, S)
    return { plan, covers }
  }

  it('is unticked when more is needed, and ticked again when it no longer is', async () => {
    const { covers } = await start()
    await covers(2)
    expect(await line()).toEqual([['600 גרם', false]])
    await covers(3)
    expect(await line()).toEqual([['900 גרם', false]])
    await covers(1)
    expect(await line()).toEqual([['300 גרם', true]])
  })

  it('goes by the amount, not by how it is written', async () => {
    const { covers } = await start(3)
    await covers(4)
    expect(await line()).toEqual([['1.5 ק"ג', false]])
  })

  it('stays ticked when less is needed, and when that is undone', async () => {
    const { covers } = await start(2)
    await covers(1)
    expect(await line()).toEqual([['300 גרם', true]])
    await covers(2)
    expect(await line()).toEqual([['600 גרם', true]])
    await covers(3)
    expect(await line()).toEqual([['900 גרם', false]])
  })

  it('goes by the last tick made by hand', async () => {
    const { covers } = await start()
    await covers(2)
    // The rest was bought, and then it turned out not to be.
    await tick(true)
    await tick(false)
    await covers(1)
    expect(await line()).toEqual([['300 גרם', false]])
  })

  it('stays ticked when the amounts cannot be compared, or only the wording changed', async () => {
    const { plan } = await start()
    const [item] = await items(planId)
    for (const text of ['', '0.3 ק"ג']) {
      await save('shopping_items', { ...item, quantity_text: text, is_checked: true })
      await regenerateShoppingList(HOME, plan, 2)
      expect(await line()).toEqual([['300 גרם', true]])
    }
  })

  it('comes back ticked with the undo button', async () => {
    const { plan } = await start()
    const before = await snapshotWeek(planId)
    await assignToDay(HOME, plan, WEDNESDAY, cook, S)
    const undo = await undoSince(before)
    expect(await line()).toEqual([['600 גרם', false]])
    await undo()
    expect(await line()).toEqual([['300 גרם', true]])
  })
})

describe('regenerateShoppingList', () => {
  it("doesn't touch lines that didn't change", async () => {
    const plan = await ensureWeekPlan(HOME, WEEK, S)
    await assignToDay(HOME, plan, WEDNESDAY, draft(1), S)
    const before = await items(plan.id)
    const queued = await db.outbox.count()
    await regenerateShoppingList(HOME, plan, 2)
    expect(await items(plan.id)).toEqual(before)
    expect(await db.outbox.count()).toBe(queued)
  })
})
