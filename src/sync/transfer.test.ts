import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../db/db'
import { save, saveInitial, stampAfter } from '../db/repo'
import { pull, push, reconcile, resetWatermarks } from './sync'
import { FakeServer } from './fakeServer'
import type { SyncTable } from '../db/db'
import type { Synced } from '../types'

const HOME = 'home'

const row = (id: string, updated_at: string, extra: object = {}): Synced =>
  ({ id, household_id: HOME, updated_at, deleted_at: null, ...extra }) as Synced
const queue = (table: SyncTable, payload: Synced) =>
  db.outbox.add({ table, row_id: payload.id, payload, queued_at: '', attempts: 0, last_error: null })

let server: FakeServer
beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  await resetWatermarks()
  server = new FakeServer()
})

describe('push', () => {
  it('sends everything waiting, however much there is', async () => {
    for (let i = 0; i < 450; i++) await queue('dishes', row(`d${i}`, '2026-12-01T10:00:00Z'))
    expect(await push(server.client(), HOME)).toBeNull()
    expect(server.table('dishes').size).toBe(450)
    expect(await db.outbox.count()).toBe(0)
  })

  it('leaves out writes from the kitchen this phone was in before joining', async () => {
    await queue('dishes', row('old', '2026-12-01T10:00:00Z', { household_id: 'before' }))
    await queue('dishes', row('new', '2026-12-01T10:00:00Z'))
    expect(await push(server.client(), HOME)).toBeNull()
    expect([...server.table('dishes').keys()]).toEqual(['new'])
    expect(await db.outbox.count()).toBe(1)
  })

  it('sends the rest when the server refuses one row, and reports it', async () => {
    server.refuse = (_, r) => (r.id === 'bad' ? { code: '23514', message: 'check failed' } : null)
    for (const id of ['a', 'bad', 'b']) await queue('cook_sessions', row(id, '2026-12-01T10:00:00Z'))
    await queue('shopping_items', row('milk', '2026-12-01T10:00:00Z'))
    expect(await push(server.client(), HOME)).toMatchObject({ code: '23514' })
    expect([...server.table('cook_sessions').keys()]).toEqual(['a', 'b'])
    expect(server.table('shopping_items').size).toBe(1)
    const left = await db.outbox.toArray()
    expect(left.map((r) => [r.row_id, r.last_error])).toEqual([['bad', 'check failed']])
  })

  it('keeps everything queued when the whole table is refused', async () => {
    server.refuse = () => ({ code: '42501', message: 'not a member' })
    await queue('dishes', row('a', '2026-12-01T10:00:00Z'))
    expect(await push(server.client(), HOME)).toMatchObject({ code: '42501' })
    expect(await db.outbox.count()).toBe(1)
  })

  it("doesn't overwrite a newer edit with an older one made offline", async () => {
    server.table('dishes').set('d', row('d', '2026-12-01T12:00:00Z', { name: 'חדש' }))
    const mine = row('d', '2026-12-01T09:00:00Z', { name: 'ישן' })
    await db.dishes.put(mine as never)
    await queue('dishes', mine)
    await push(server.client(), HOME)
    expect(server.table('dishes').get('d')).toMatchObject({ name: 'חדש' })
    expect(await db.dishes.get('d')).toMatchObject({ name: 'חדש' })
    expect(await db.outbox.count()).toBe(0)
  })
})

describe('pull and reconcile', () => {
  it('reads past a full page, even when another table is newer', async () => {
    for (let i = 0; i < 1200; i++) {
      const at = new Date(Date.UTC(2026, 10, 1) + i * 1000).toISOString()
      server.table('dishes').set(`d${i}`, row(`d${i}`, at))
    }
    server.table('shopping_items').set('s', row('s', '2026-12-20T10:00:00Z'))
    await pull(server.client())
    expect(await db.dishes.count()).toBe(1200)
  })

  it('finds an edit that was made before the last sync but sent after it', async () => {
    server.table('dishes').set('a', row('a', '2026-12-01T12:00:00Z'))
    await pull(server.client())
    server.table('dishes').set('late', row('late', '2026-12-01T09:00:00Z'))
    await pull(server.client())
    expect(await db.dishes.get('late')).toBeUndefined()
    await reconcile(server.client())
    expect(await db.dishes.get('late')).toBeDefined()
  })
})

describe('stamps', () => {
  it('always puts an edit after the version it replaces, on a slow clock too', async () => {
    const ahead = new Date(Date.now() + 120_000).toISOString()
    expect(Date.parse(stampAfter(ahead))).toBe(Date.parse(ahead) + 1)
    await db.dishes.put(row('d', ahead) as never)
    const saved = await save('dishes', row('d', ahead))
    expect(Date.parse(saved.updated_at)).toBeGreaterThan(Date.parse(ahead))
  })

  it("never writes an automatic row over one that's there", async () => {
    await db.daySlots.put(row('day', '2026-12-01T09:00:00Z', { role: 'cook' }) as never)
    await saveInitial('day_slots', [row('day', '', { role: 'empty' }), row('day2', '', { role: 'empty' })])
    expect(await db.daySlots.get('day')).toMatchObject({ role: 'cook' })
    expect(await db.daySlots.get('day2')).toMatchObject({ role: 'empty' })
  })
})
