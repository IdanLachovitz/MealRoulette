import 'fake-indexeddb/auto'
import { expect, it } from 'vitest'
import { db } from '../db/db'
import { blankDish } from '../db/seed'
import { DEFAULT_SETTINGS } from '../types'
import type { CookSession } from '../types'
import { cleanOldData } from './cleanup'
import { assignToDay, loadWeek } from './week'

const H = 'house-1'
const DATES = ['23', '24', '25', '26', '27', '28', '29'].map((d) => `2026-08-${d}`)
const base = { household_id: H, updated_at: '2026-08-20T00:00:00.000Z', deleted_at: null }

it('puts right what was saved before the fixes, once', async () => {
  const plan = {
    ...base,
    id: 'plan',
    week_start_date: DATES[0],
    planning_params: { cook_days_count: 3, include_leftovers: true, max_prep_time: null },
    status: 'draft' as const,
  }
  await db.weekPlans.put(plan)
  await db.daySlots.bulkPut(
    DATES.map((date) => ({ ...base, id: date, week_plan_id: 'plan', date, role: 'empty' as const, cook_session_id: null })),
  )
  await db.dishes.put({
    ...blankDish(H, 'עוף', 12.5),
    id: 'dish',
    max_cover_days: 4,
    ingredients: [{ name: 'עוף', quantity: 800, unit: 'גרם', is_scalable: true, aisle: 'בשר ודגים' }],
  })
  const session = await assignToDay(H, plan, DATES[6], { source_type: 'dish', dish_id: 'dish', minutes: 30 }, DEFAULT_SETTINGS)
  await db.cookSessions.put({ ...session, covers_days: 4, servings: 8 })
  const deleted: CookSession = { ...session, id: 'gone', cook_date: DATES[0], is_cooked: true, deleted_at: base.updated_at }
  await db.cookSessions.put(deleted)
  const history = (id: string, cooked_on: string) => ({ ...base, id, entity_type: 'dish' as const, entity_id: 'dish', cooked_on })
  await db.cookHistory.bulkPut([history('orphan', DATES[0]), history('older', '2026-07-01')])
  await db.fridgeItems.bulkPut(
    ['עגבניות, בצל', 'פטריות', 'פטריות'].map((name, i) => ({
      id: `f${i}`,
      household_id: H,
      name,
      created_at: `2026-08-2${i}T00:00:00.000Z`,
    })),
  )

  await cleanOldData(H, DATES[3])

  const [after] = (await loadWeek('plan')).sessions
  expect([after.covers_days, after.servings]).toEqual([1, 2])
  const list = (await db.shoppingItems.toArray()).filter((i) => !i.deleted_at)
  expect(list.map((i) => i.quantity_text)).toEqual(['200 גרם'])
  expect((await db.cookHistory.toArray()).filter((h) => !h.deleted_at).map((h) => h.id)).toEqual(['older'])
  expect((await db.dishes.get('dish'))!.prep_time_minutes).toBe(13)
  expect((await db.fridgeItems.orderBy('created_at').toArray()).map((i) => i.name)).toEqual(['עגבניות', 'בצל', 'פטריות'])

  await db.dishes.update('dish', { prep_time_minutes: 7.5 })
  await cleanOldData(H, DATES[3])
  expect((await db.dishes.get('dish'))!.prep_time_minutes).toBe(7.5)
})
