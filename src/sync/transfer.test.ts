import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../db/db'
import { save, saveInitial, stampAfter } from '../db/repo'
import { ensurePublished, receiveLive, retryDelay, pull, push, reconcile, resetWatermarks } from './sync'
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
  await resetWatermarks(HOME)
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

describe('publishing on sign-in', () => {
  const kitchen = (id: string) => ({ ...row(id, '2026-12-01T10:00:00Z', { name: 'מטבח', invite_code: 'ABC234', settings: {} }), household_id: id })
  const accept = (calls: string[]) => {
    server.rpc = async (name, args) => {
      calls.push(`${name} ${args.p_id}`)
      server.table('household_members').set(`${args.p_id}`, { household_id: args.p_id, user_id: 'me' } as never)
      return { error: null }
    }
  }

  it('publishes a kitchen the server has not met, once', async () => {
    const calls: string[] = []
    accept(calls)
    await db.households.put(kitchen('k1') as never)
    await ensurePublished(server.client(), 'me', 'k1')
    await ensurePublished(server.client(), 'me', 'k1')
    expect(calls).toEqual(['create_household k1'])
  })

  it('leaves a kitchen this account already belongs to alone', async () => {
    const calls: string[] = []
    accept(calls)
    await db.households.put(kitchen('k2') as never)
    server.table('household_members').set('m', { household_id: 'k2', user_id: 'me' } as never)
    await ensurePublished(server.client(), 'me', 'k2')
    expect(calls).toEqual([])
  })

  it('joins with the code on the phone when the kitchen is there under another account', async () => {
    const calls: unknown[] = []
    server.rpc = async (name, args) => {
      calls.push([name, args.p_invite_code])
      return name === 'create_household' ? { error: { code: 'MR001' } } : { data: { id: 'k4' }, error: null }
    }
    await db.households.put(kitchen('k4') as never)
    await ensurePublished(server.client(), 'other', 'k4')
    await ensurePublished(server.client(), 'other', 'k4')
    expect(calls).toEqual([['create_household', 'ABC234'], ['join_household', 'ABC234']])
  })

  it("doesn't pass for a member when the code is refused, or opens another kitchen", async () => {
    await db.households.put(kitchen('k5') as never)
    for (const join of [{ error: { message: 'הקוד לא נמצא' } }, { data: { id: 'elsewhere' }, error: null }]) {
      server.rpc = async (name) => (name === 'create_household' ? { error: { code: 'MR001' } } : join)
      await expect(ensurePublished(server.client(), 'other', 'k5')).rejects.toBeTruthy()
    }
  })

  it('tries again after a failure', async () => {
    await db.households.put(kitchen('k3') as never)
    await expect(ensurePublished(server.client(), 'me', 'k3')).rejects.toBeTruthy()
    const calls: string[] = []
    accept(calls)
    await ensurePublished(server.client(), 'me', 'k3')
    expect(calls).toEqual(['create_household k3'])
  })
})

describe('retrying', () => {
  it('waits longer each time, and gives up on a row the server will never take', () => {
    expect([1, 2, 3, 9].map((n) => retryDelay(n, new Error('network')))).toEqual([15_000, 30_000, 60_000, 300_000])
    expect(retryDelay(1, { code: '23514' })).toBeNull()
    expect(retryDelay(1, { code: '42501' })).toBe(15_000)
  })
})

describe('live changes', () => {
  it('shows a tick from the other phone without waiting for a sync', async () => {
    await db.shoppingItems.put(row('milk', '2026-12-01T10:00:00Z', { is_checked: false }) as never)
    expect(await receiveLive('shopping_items', row('milk', '2026-12-01T10:00:01+00:00', { is_checked: true }), true)).toBe(true)
    expect(await db.shoppingItems.get('milk')).toMatchObject({ is_checked: true })
  })

  it("ignores this phone's own write coming back, and an older one", async () => {
    await db.shoppingItems.put(row('milk', '2026-12-01T10:00:00.000Z', { is_checked: true }) as never)
    expect(await receiveLive('shopping_items', row('milk', '2026-12-01T10:00:00+00:00'), true)).toBe(false)
    expect(await receiveLive('shopping_items', row('milk', '2026-12-01T09:00:00+00:00', { is_checked: false }), true)).toBe(false)
    expect(await db.shoppingItems.get('milk')).toMatchObject({ is_checked: true })
  })

  it('leaves a dish, or a message with fields cut, to the sync', async () => {
    expect(await receiveLive('dishes', row('d', '2026-12-01T10:00:00Z'), true)).toBe(true)
    expect(await receiveLive('shopping_items', row('s', '2026-12-01T10:00:00Z'), false)).toBe(true)
    expect(await db.dishes.count()).toBe(0)
    expect(await db.shoppingItems.count()).toBe(0)
  })
})

describe('pull and reconcile', () => {
  it("reads only this kitchen, and keeps another kitchen's progress apart", async () => {
    server.table('dishes').set('mine', row('mine', '2026-12-01T10:00:00Z'))
    server.table('dishes').set('theirs', row('theirs', '2026-12-20T10:00:00Z', { household_id: 'other' }))
    await pull(server.client(), 'other')
    await pull(server.client(), HOME)
    await reconcile(server.client(), HOME)
    expect((await db.dishes.toArray()).map((d) => d.id).sort()).toEqual(['mine', 'theirs'])
    await db.dishes.clear()
    await resetWatermarks(HOME)
    await pull(server.client(), HOME)
    expect((await db.dishes.toArray()).map((d) => d.id)).toEqual(['mine'])
  })

  it('reads past a full page, even when another table is newer', async () => {
    for (let i = 0; i < 1200; i++) {
      const at = new Date(Date.UTC(2026, 10, 1) + i * 1000).toISOString()
      server.table('dishes').set(`d${i}`, row(`d${i}`, at))
    }
    server.table('shopping_items').set('s', row('s', '2026-12-20T10:00:00Z'))
    await pull(server.client(), HOME)
    expect(await db.dishes.count()).toBe(1200)
  })

  it('finds an edit that was made before the last sync but sent after it', async () => {
    server.table('dishes').set('a', row('a', '2026-12-01T12:00:00Z'))
    await pull(server.client(), HOME)
    server.table('dishes').set('late', row('late', '2026-12-01T09:00:00Z'))
    await pull(server.client(), HOME)
    expect(await db.dishes.get('late')).toBeUndefined()
    await reconcile(server.client(), HOME)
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
