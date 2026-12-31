/**
 * Every write in the app goes through here.
 *
 * The rule from the architecture note: write locally first, update the UI, then
 * queue for the server. Nothing in the UI ever awaits the network.
 */
import { db, getMeta, setMeta, TABLE_MAP } from './db'
import type { SyncTable } from './db'
import type { Dish, Synced } from '../types'
import { photoChanged, USER_ID_KEY } from './photoChoices'
import { requestSync } from '../sync/sync'

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

export function now(): string {
  return new Date().toISOString()
}

export async function currentHouseholdId(): Promise<string> {
  return getMeta<string>('household_id', '')
}

export async function setCurrentHouseholdId(id: string): Promise<void> {
  await setMeta('household_id', id)
}

/**
 * The time to stamp an edit with: now, but always later than the version being
 * replaced. Phones' clocks disagree, and with a plain "now" an edit made on a
 * phone running two minutes slow would lose to the older version it was made
 * on top of.
 */
export function stampAfter(previous: string | undefined): string {
  const before = previous ? Date.parse(previous) : NaN
  const time = Date.now()
  return new Date(Number.isFinite(before) && before >= time ? before + 1 : time).toISOString()
}

/** The stamp on a row nobody has touched yet; any real edit, from any phone, beats it. */
export const UNTOUCHED = '1970-01-01T00:00:00.000Z'

/** Local write + outbox entry, in one transaction so they cannot diverge. */
export async function save<T extends Synced>(table: SyncTable, row: T): Promise<T> {
  const stamped = { ...row }
  const me = table === 'dishes' ? await getMeta<string>(USER_ID_KEY, '') : ''
  let newPhoto = false
  await db.transaction('rw', TABLE_MAP[table]() as never, db.outbox, async () => {
    const existing = (await TABLE_MAP[table]().get(row.id)) as Synced | undefined
    stamped.updated_at = stampAfter(existing?.updated_at)
    if (table === 'dishes' && existing && photoChanged(existing as Dish, stamped as unknown as Dish)) {
      newPhoto = true
      ;(stamped as unknown as Dish).photo_by = me || null
    }
    await (TABLE_MAP[table]() as never as { put(v: unknown): Promise<unknown> }).put(stamped)
    await db.outbox.add({
      table,
      row_id: stamped.id,
      payload: stamped,
      queued_at: now(),
      attempts: 0,
      last_error: null,
    })
  })
  // The photo just set here is everyone's now, so there's nothing left to choose.
  if (newPhoto) await db.photoChoices.delete(row.id)
  requestSync()
  return stamped
}

/**
 * `derived` is for rows a phone works out again after a sync, rather than
 * something someone did on it. They only just replace the version they came
 * from, and not "now": the phone where it was done may still be sending its own
 * version, and that one has to win.
 */
export async function saveMany<T extends Synced>(table: SyncTable, rows: T[], derived = false): Promise<T[]> {
  const stamped = rows.map((r) => ({ ...r }))
  await db.transaction('rw', TABLE_MAP[table]() as never, db.outbox, async () => {
    const existing = await (
      TABLE_MAP[table]() as never as { bulkGet(ids: string[]): Promise<(Synced | undefined)[]> }
    ).bulkGet(rows.map((r) => r.id))
    stamped.forEach((s, i) => {
      const before = Date.parse(existing[i]?.updated_at ?? '')
      s.updated_at = derived && before ? new Date(before + 1).toISOString() : stampAfter(existing[i]?.updated_at)
    })
    await (TABLE_MAP[table]() as never as { bulkPut(v: unknown[]): Promise<unknown> }).bulkPut(
      stamped,
    )
    await db.outbox.bulkAdd(
      stamped.map((s) => ({
        table,
        row_id: s.id,
        payload: s,
        queued_at: now(),
        attempts: 0,
        last_error: null,
      })),
    )
  })
  requestSync()
  return stamped
}

/**
 * Write rows the app makes by itself (an empty week), stamped UNTOUCHED and
 * only where there's nothing yet. A phone opening next week before it has
 * synced must not wipe the plan the other phone already made for it.
 */
export async function saveInitial<T extends Synced>(table: SyncTable, rows: T[]): Promise<void> {
  const target = TABLE_MAP[table]() as never as {
    bulkGet(ids: string[]): Promise<unknown[]>
    bulkPut(v: unknown[]): Promise<unknown>
  }
  await db.transaction('rw', TABLE_MAP[table]() as never, db.outbox, async () => {
    const existing = await target.bulkGet(rows.map((r) => r.id))
    const fresh = rows.filter((_, i) => !existing[i]).map((r) => ({ ...r, updated_at: UNTOUCHED }))
    if (fresh.length === 0) return
    await target.bulkPut(fresh)
    await db.outbox.bulkAdd(
      fresh.map((s) => ({
        table,
        row_id: s.id,
        payload: s,
        queued_at: now(),
        attempts: 0,
        last_error: null,
      })),
    )
  })
  requestSync()
}

/**
 * Soft delete. Rows are tombstoned rather than dropped so the other device learns
 * about the deletion on its next pull instead of resurrecting the row.
 */
export async function remove<T extends Synced>(table: SyncTable, row: T): Promise<void> {
  await save(table, { ...row, deleted_at: now() })
}

export function alive<T extends Synced>(rows: T[] | undefined): T[] {
  return (rows ?? []).filter((r) => !r.deleted_at)
}
