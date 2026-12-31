import { db, getMeta, setMeta } from '../db/db'
import { alive, newId, remove, save } from '../db/repo'
import { toISODate } from '../engine/dates'

import { applyWholeDishAmounts } from '../db/seed'
import { newFridgeItems } from '../engine/fridge'

import { findDoubtfulAmounts } from './amounts'
import { applyPrepTime, repairWeeks } from './week'

/**
 * Once per household, puts right what was saved before the QA fixes. They
 * changed what gets written from then on, so an existing week, history or
 * fridge went on showing the old bugs.
 *
 * Runs once the first sync has settled (see state.tsx): these rows are stamped
 * as newest, and written earlier they'd win over what the other phone changed
 * meanwhile.
 */
export async function cleanOldData(householdId: string, today = toISODate(new Date())): Promise<void> {
  // Goes up with each change to what these work out. Everything below only
  // touches what's still wrong, so a phone that ran an earlier one can run it
  // again. 6: extra days add food, and seasoning doesn't grow.
  const key = `qa_cleanup_6:${householdId}`
  if (await getMeta<boolean>(key, false)) return

  // First: the lists below are worked out from these.
  await applyWholeDishAmounts(householdId)
  await findDoubtfulAmounts(householdId)

  // Cuts cooks down to the days they really have, and works the shopping lists
  // out again by today's rules.
  await repairWeeks(householdId, today)

  // History of cooks marked by mistake and then deleted: it kept their dish in
  // cooldown. Only where the deleted cook is still known, and no other cook of
  // that day explains the row.
  const sessions = (await db.cookSessions.toArray()).filter((s) => s.household_id === householdId)
  for (const row of alive(await db.cookHistory.where('household_id').equals(householdId).toArray())) {
    const cooks = sessions.filter(
      (s) =>
        s.is_cooked &&
        s.cook_date === row.cooked_on &&
        [s.dish_id, s.protein_id, s.carb_id, s.veg_id].includes(row.entity_id),
    )
    if (cooks.length && cooks.every((s) => s.deleted_at)) await remove('cook_history', row)
  }

  // Prep times the server's whole-number column refuses, which held up the sync
  // of everything behind them. A negative one becomes the form's own default.
  const fixTime = (minutes: number) => (minutes < 0 ? 40 : Math.round(minutes))
  for (const d of alive(await db.dishes.where('household_id').equals(householdId).toArray())) {
    const prep_time_minutes = fixTime(d.prep_time_minutes)
    if (prep_time_minutes !== d.prep_time_minutes) await save('dishes', { ...d, prep_time_minutes })
  }
  for (const c of alive(await db.components.where('household_id').equals(householdId).toArray())) {
    const prep_time_minutes = fixTime(c.prep_time_minutes)
    if (prep_time_minutes !== c.prep_time_minutes) await save('components', { ...c, prep_time_minutes })
  }

  // Cooks planned before their dish's time was corrected.
  const planned = alive(await db.cookSessions.toArray()).filter((s) => s.household_id === householdId && !s.is_cooked)
  for (const id of new Set(planned.map((s) => s.dish_id ?? s.protein_id ?? s.carb_id ?? s.veg_id))) {
    if (id) await applyPrepTime(id, householdId)
  }

  // Fridge items typed as one list, or twice.
  await db.transaction('rw', db.fridgeItems, async () => {
    const items = await db.fridgeItems.where('household_id').equals(householdId).sortBy('created_at')
    const names: string[] = []
    for (const item of items) {
      const parts = newFridgeItems(item.name, names)
      names.push(...parts)
      if (parts.length === 1 && parts[0] === item.name) continue
      await db.fridgeItems.delete(item.id)
      const at = Date.parse(item.created_at)
      await db.fridgeItems.bulkAdd(
        parts.map((name, i) => ({ ...item, id: newId(), name, created_at: new Date(at + i).toISOString() })),
      )
    }
  })

  await setMeta(key, true)
}
