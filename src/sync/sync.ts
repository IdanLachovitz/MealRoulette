/**
 * Push-then-pull sync loop.
 *
 * Push: drain the outbox. A failed row stays queued and is retried.
 * Pull: ask the server for everything changed since our last watermark, and
 *       merge it in.
 * Reconcile: now and then, compare ids and stamps to catch late arrivals.
 *
 * Conflicts are Last Write Wins on updated_at, with one exception: a cook
 * session locked here wins even against a newer remote write, because a lock is
 * an explicit "do not touch this" from the user (FR-4.3). That holds until the
 * lock has been sent: after that the other phone has seen it, and unlocking or
 * deleting the cook there is a decision too.
 */
import { db, getMeta, setMeta, TABLE_MAP } from '../db/db'
import type { OutboxRow, SyncTable } from '../db/db'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { CookSession, Dish, Synced } from '../types'
import { UNTOUCHED } from '../db/repo'
import { keepReplacedPhoto, offerEarlierPhotos, USER_ID_KEY } from '../db/photoChoices'
import { getSupabase, isSyncConfigured } from './supabase'

/**
 * How far each table was read, kept per kitchen. With one set for the phone, a
 * sync still running while the user joined another kitchen wrote its marks over
 * the fresh ones, and the joined kitchen's older rows were skipped.
 */
const watermarksKey = (householdId: string) => `sync_watermarks:${householdId}`
/** The ids-and-stamps comparison joins a sync at most this often. */
const RECONCILE_MS = 10 * 60_000
let lastReconcile = 0
/** The account and kitchen already known to belong together, so it's asked once per launch. */
let publishedAs = ''

/** Tables the days and the shopping list are worked out from (see repairWeeks). */
const PLAN_SOURCES = new Set<SyncTable>(['households', 'dishes', 'components', 'week_plans', 'cook_sessions'])
// Starts true: what arrived just before the app was last closed may not have
// been worked through.
let planChanged = true
let afterPlanChange: ((householdId: string) => Promise<void>) | null = null

/**
 * What to run once a sync has brought in changes to the plan. Handed in rather
 * than imported: the week service already depends on this module, through repo.
 * Only the tables above count, never the days or the list themselves, so two
 * phones can't keep answering each other's repairs.
 */
export function onPlanChange(fn: (householdId: string) => Promise<void>): void {
  afterPlanChange = fn
}
const TABLES: SyncTable[] = [
  'households',
  'dishes',
  'components',
  'week_plans',
  'cook_sessions',
  'day_slots',
  'cook_history',
  'shopping_items',
]

/** `signed_out`: sync is set up but nobody is signed in, so nothing leaves this device. */
export type SyncState = 'off' | 'signed_out' | 'idle' | 'syncing' | 'offline' | 'error'

let state: SyncState = isSyncConfigured ? 'idle' : 'off'
let pendingCount = 0
let problem: string | null = null
let running = false
let queuedAgain = false
const listeners = new Set<() => void>()

export function getSyncState(): { state: SyncState; pending: number; problem: string | null } {
  return { state, pending: pendingCount, problem }
}

export function subscribeSync(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function emit(next: SyncState) {
  state = next
  listeners.forEach((l) => l())
}

/**
 * How long to wait before trying again after the nth failure in a row, or null
 * when trying again won't help: a row the server finds unacceptable stays so.
 */
export function retryDelay(failures: number, error: unknown): number | null {
  if (isRowError((error ?? {}) as { code?: string })) return null
  return Math.min(15_000 * 2 ** (failures - 1), 5 * 60_000)
}
let failures = 0
let retryTimer: ReturnType<typeof setTimeout> | undefined

/** Fire-and-forget nudge. Safe to call on every write. */
export function requestSync(): void {
  if (!isSyncConfigured) return
  if (running) {
    queuedAgain = true
    return
  }
  void runSync()
}

export async function runSync(): Promise<void> {
  if (!isSyncConfigured) return
  if (running) {
    queuedAgain = true
    return
  }
  running = true
  clearTimeout(retryTimer)
  emit('syncing')

  try {
    const client = await getSupabase()!
    const { data } = await client.auth.getSession()
    const householdId = await getMeta<string>('household_id', '')
    if (!data.session) {
      // Not signed in yet — stay local, the outbox keeps everything safe.
      pendingCount = (await pendingRows(householdId)).length
      problem = null
      emit('signed_out')
      return
    }
    await setMeta(USER_ID_KEY, data.session.user.id)
    await ensurePublished(client, data.session.user.id, householdId)
    // A failed push still pulls: not being able to send is no reason to stop
    // hearing from the other phone.
    const failure = await push(client, householdId)
    await pull(client, householdId)
    await offerEarlierPhotos(householdId)
    if (Date.now() - lastReconcile >= RECONCILE_MS) {
      await reconcile(client, householdId)
      lastReconcile = Date.now()
    }
    if (planChanged && afterPlanChange) {
      planChanged = false
      await afterPlanChange(householdId)
    }
    if (failure) throw failure
    problem = null
    failures = 0
    pendingCount = (await pendingRows(householdId)).length
    emit('idle')
  } catch (err) {
    pendingCount = await getMeta<string>('household_id', '')
      .then(pendingRows)
      .then((rows) => rows.length)
    problem = (err as { message?: string } | null)?.message ?? null
    emit(navigator.onLine ? 'error' : 'offline')
    console.warn('[sync]', err)
    // Nothing runs on a clock, so a failure has to arrange its own second try.
    // With no network there's no point: coming back online starts a sync.
    const wait = navigator.onLine ? retryDelay(++failures, err) : null
    if (wait !== null) retryTimer = setTimeout(requestSync, wait)
  } finally {
    running = false
    if (queuedAgain) {
      queuedAgain = false
      void runSync()
    }
  }
}

/** create_household's error for a kitchen that exists and isn't this account's (supabase/schema.sql). */
const NOT_A_MEMBER = 'MR001'

/**
 * Signing in is all it takes to put this kitchen on the server. It used to need
 * a button of its own, and until someone pressed it the server refused every
 * row and the join code on the screen led nowhere.
 */
export async function ensurePublished(client: SupabaseClient, userId: string, householdId: string): Promise<void> {
  const key = `${userId}:${householdId}`
  if (!householdId || publishedAs === key) return
  const { data, error } = await client
    .from('household_members')
    .select('household_id')
    .eq('household_id', householdId)
    .eq('user_id', userId)
  if (error) throw error
  if (!data?.length) {
    const household = await db.households.get(householdId)
    if (!household) return
    const { error: refused } = await client.rpc('create_household', {
      p_id: household.id,
      p_name: household.name,
      p_invite_code: household.invite_code,
      p_settings: household.settings,
    })
    if (refused) {
      // Another account signed in on a phone that already holds the kitchen: the
      // server has it, and doesn't let anyone in by its id. The code is on this
      // phone, so it joins as anyone else would.
      if ((refused as { code?: string }).code !== NOT_A_MEMBER || !household.invite_code) throw refused
      const { data: joined, error: notJoined } = await client.rpc('join_household', { p_invite_code: household.invite_code })
      if (notJoined) throw notJoined
      if ((Array.isArray(joined) ? joined[0] : joined)?.id !== householdId) throw refused
    }
  }
  publishedAs = key
}

type PendingRow = OutboxRow & { payload: Synced }

/** Rows per request. Dishes carry their photos, so these are kept modest. */
const PUSH_BATCH = 100
const PULL_PAGE = 1000

const time = (stamp: string) => Date.parse(stamp) || 0

/**
 * What this phone still has to send, for the household it's in now. A phone
 * that joined a partner's kitchen may still hold writes from the kitchen it had
 * before; the server refuses those, and they used to block everything after
 * them, so the joined kitchen never arrived. They stay in the outbox unsent.
 */
async function pendingRows(householdId: string): Promise<PendingRow[]> {
  const rows = (await db.outbox.orderBy('seq').toArray()) as PendingRow[]
  return rows.filter((r) => r.payload.household_id === householdId)
}

/** Postgres says this very row is unacceptable (a failed check, a bad value), so resending won't help. */
function isRowError(error: { code?: string }): boolean {
  return /^(22|23)/.test(error.code ?? '')
}

/**
 * Send everything waiting. A table that fails doesn't hold up the others, and a
 * single row the server won't take doesn't hold up its table: it stays queued,
 * with the reason, while the rest go through. The tables go up side by side, so
 * planning a day (a cook, its days, its shopping) takes as long as one table
 * rather than all of them in a row. Returns the first failure.
 */
export async function push(client: SupabaseClient, householdId: string): Promise<unknown> {
  const pending = await pendingRows(householdId)
  const failures = await Promise.all(TABLES.map((table) => pushTable(client, table, pending)))
  return failures.find((f) => f != null) ?? null
}

async function pushTable(client: SupabaseClient, table: SyncTable, pending: PendingRow[]): Promise<unknown> {
  let failure: unknown = null
  const queued = pending.filter((r) => r.table === table)
  // Collapse repeated writes to the same row — only the last payload matters.
  const latest = new Map<string, Synced>()
  for (const row of queued) latest.set(row.row_id, row.payload)
  const rows = [...latest.values()]

  for (let i = 0; i < rows.length; i += PUSH_BATCH) {
    const batch = rows.slice(i, i + PUSH_BATCH)
    const refused = new Set<string>()
    try {
      const checked = await dropOutdated(client, table, batch)
      // Rows the app made by itself only fill a gap. Someone's real edit can
      // land between the check above and this write, and must not be replaced.
      const fillers = checked.filter((r) => time(r.updated_at) <= time(UNTOUCHED))
      if (fillers.length) {
        const { error } = await client
          .from(table)
          .upsert(fillers as never[], { onConflict: 'id', ignoreDuplicates: true })
        if (error) throw error
      }
      const ready = checked.filter((r) => !fillers.includes(r))
      if (ready.length) {
        const { error } = await client.from(table).upsert(ready as never[], { onConflict: 'id' })
        if (error && !isRowError(error)) throw error
        if (error) {
          for (const row of ready) {
            const { error: rowError } = await client.from(table).upsert([row] as never[], { onConflict: 'id' })
            if (!rowError) continue
            if (!isRowError(rowError)) throw rowError
            refused.add(row.id)
            failure ??= rowError
            const seqs = queued.filter((q) => q.row_id === row.id).map((q) => q.seq!)
            await db.outbox.where('seq').anyOf(seqs).modify((q) => {
              q.attempts++
              q.last_error = rowError.message
            })
          }
        }
      }
    } catch (err) {
      failure ??= err
      break
    }
    const sent = new Set(batch.map((r) => r.id).filter((id) => !refused.has(id)))
    await db.outbox.bulkDelete(queued.filter((q) => sent.has(q.row_id)).map((q) => q.seq!))
  }
  return failure
}

/**
 * Last write wins on the way up too. An upsert overwrites whatever is there, so
 * a phone coming back from a day offline used to replace its partner's newer
 * edits with its own older ones. Rows the server has in a newer version are
 * taken from it instead of sent.
 */
async function dropOutdated(client: SupabaseClient, table: SyncTable, rows: Synced[]): Promise<Synced[]> {
  const { data, error } = await client
    .from(table)
    .select(table === 'cook_sessions' ? 'id,updated_at,is_locked' : 'id,updated_at')
    .in('id', rows.map((r) => r.id))
  if (error) throw error
  const remote = new Map(((data ?? []) as unknown as Synced[]).map((r) => [r.id, r]))
  const outdated = rows.filter((row) => {
    const there = remote.get(row.id)
    return !!there && time(there.updated_at) > time(row.updated_at) && !shouldKeepLocal(table, row, there)
  })
  if (outdated.length === 0) return rows
  await fetchRows(client, table, outdated.map((r) => r.id))
  const skip = new Set(outdated.map((r) => r.id))
  return rows.filter((r) => !skip.has(r.id))
}

/** Fetch these rows in full and merge them in. */
async function fetchRows(client: SupabaseClient, table: SyncTable, ids: string[]): Promise<void> {
  for (let i = 0; i < ids.length; i += PUSH_BATCH) {
    const { data, error } = await client.from(table).select('*').in('id', ids.slice(i, i + PUSH_BATCH))
    if (error) throw error
    await applyRemote(table, (data ?? []) as Synced[])
  }
}

/** Forget how far each table was read, so the next sync starts from the beginning. */
export async function resetWatermarks(householdId: string): Promise<void> {
  await setMeta(watermarksKey(householdId), {})
  lastReconcile = 0
}

/**
 * Everything changed since last time, table by table, a page at a time. Each
 * table keeps its own watermark: with one shared between them, a table with
 * more changes than fit in a request had its remainder skipped for good once
 * another table's newer rows moved the mark past it. Only this kitchen's rows
 * are asked for: an account that joined a partner's is still a member of its own.
 *
 * The first pages are fetched together, since usually there's nothing past them,
 * but merged in table order, so a cook is here before the days that point at it.
 */
export async function pull(client: SupabaseClient, householdId: string): Promise<void> {
  const marks = await getMeta<Partial<Record<SyncTable, string>>>(watermarksKey(householdId), {})
  const sinceOf = (table: SyncTable) => marks[table] ?? '1900-01-01T00:00:00Z' // before UNTOUCHED rows, so they arrive too
  const page = async (table: SyncTable, since: string, from: number) =>
    client
      .from(table)
      .select('*')
      .eq('household_id', householdId)
      .gt('updated_at', since)
      .order('updated_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + PULL_PAGE - 1)
  const first = await Promise.all(TABLES.map((table) => page(table, sinceOf(table), 0)))

  for (const [i, table] of TABLES.entries()) {
    const since = sinceOf(table)
    let newest = since
    for (let from = 0; ; from += PULL_PAGE) {
      const { data, error } = from === 0 ? first[i] : await page(table, since, from)
      if (error) throw error
      const rows = (data ?? []) as Synced[]
      if (rows.length === 0) break
      await applyRemote(table, rows)
      newest = rows[rows.length - 1].updated_at
      if (rows.length < PULL_PAGE) break
    }
    if (newest !== since) {
      marks[table] = newest
      await setMeta(watermarksKey(householdId), marks)
    }
  }
}

/**
 * Catches what the watermark can't. Rows are stamped when they're *edited*, so
 * an edit made offline in the morning and sent in the evening arrives stamped
 * with the morning, behind a mark that has already moved on, and the other
 * phone would never see it. Every so often the ids and stamps alone (small,
 * without the photos) are compared, and only rows that differ are fetched.
 */
export async function reconcile(client: SupabaseClient, householdId: string): Promise<void> {
  for (const table of TABLES) {
    const local = TABLE_MAP[table]() as unknown as { bulkGet(ids: string[]): Promise<(Synced | undefined)[]> }
    for (let from = 0; ; from += PULL_PAGE) {
      const { data, error } = await client
        .from(table)
        .select('id,updated_at')
        .eq('household_id', householdId)
        .order('id', { ascending: true })
        .range(from, from + PULL_PAGE - 1)
      if (error) throw error
      const rows = (data ?? []) as Pick<Synced, 'id' | 'updated_at'>[]
      if (rows.length === 0) break
      const here = await local.bulkGet(rows.map((r) => r.id))
      // The other way round: newer here with nothing waiting to be sent, which
      // happens when two phones write the same row at the same moment.
      const ahead = here.filter((l, i): l is Synced => !!l && time(l.updated_at) > time(rows[i].updated_at))
      for (const row of ahead) {
        if (await db.outbox.where('row_id').equals(row.id).count()) continue
        await db.outbox.add({
          table,
          row_id: row.id,
          payload: row,
          queued_at: new Date().toISOString(),
          attempts: 0,
          last_error: null,
        })
        queuedAgain = true
      }
      const missing = rows.filter((r, i) => !here[i] || time(r.updated_at) > time(here[i]!.updated_at))
      if (missing.length) await fetchRows(client, table, missing.map((r) => r.id))
      if (rows.length < PULL_PAGE) break
    }
  }
}

/** Merge a batch of server rows into the local tables under the LWW rules. */
export async function applyRemote(table: SyncTable, rows: Synced[]): Promise<void> {
  const dexieTable = TABLE_MAP[table]() as unknown as {
    get(id: string): Promise<Synced | undefined>
    bulkPut(rows: unknown[]): Promise<unknown>
  }

  const toWrite: Synced[] = []
  for (const remote of rows) {
    const local = await dexieTable.get(remote.id)
    // Only a lock still waiting to be sent outranks a newer change.
    const unsent = table !== 'cook_sessions' || (await db.outbox.where('row_id').equals(remote.id).count()) > 0
    if (local && shouldKeepLocal(table, local, remote, unsent)) continue
    // Our own rows come back in every pull; those are no news.
    if (PLAN_SOURCES.has(table) && time(remote.updated_at) !== time(local?.updated_at ?? '')) planChanged = true
    if (table === 'dishes' && local) await keepReplacedPhoto(local as Dish, remote as Dish)
    toWrite.push(remote)
  }
  if (toWrite.length) await dexieTable.bulkPut(toWrite)
}

export function shouldKeepLocal(table: SyncTable, local: Synced, remote: Synced, unsent = true): boolean {
  // A locked session is the user saying "leave this alone" — it outranks recency.
  if (table === 'cook_sessions' && unsent) {
    const localSession = local as CookSession
    const remoteSession = remote as CookSession
    if (localSession.is_locked && !remoteSession.is_locked) return true
  }
  // Compared as times: the server writes the same moment differently ("+00:00").
  return time(local.updated_at) > time(remote.updated_at)
}

/**
 * Tables whose rows are taken straight from the realtime message, so a tick on
 * the shopping list shows on the other phone at once. Not dishes, components or
 * the household: a big row (a dish with its photo) can arrive with fields cut.
 */
const LIVE_TABLES = new Set<SyncTable>(['week_plans', 'cook_sessions', 'day_slots', 'cook_history', 'shopping_items'])

/**
 * A change the server just announced. False when it's no news here, which is
 * mostly this phone's own writes coming back: those used to cost a full sync each.
 */
export async function receiveLive(table: SyncTable, row: Partial<Synced>, complete: boolean): Promise<boolean> {
  if (!row.id || !row.updated_at) return true
  const here = (await TABLE_MAP[table]().get(row.id)) as Synced | undefined
  if (here && time(here.updated_at) >= time(row.updated_at)) return false
  if (complete && LIVE_TABLES.has(table)) await applyRemote(table, [row as Synced])
  return true
}

/**
 * Realtime + connectivity wiring. Called once at start-up.
 *
 * Syncs only when there's a reason to: a change here (repo.ts), a change the
 * server announces, or a stretch in which announcements could have been missed
 * (the app was in the background, offline, or its live connection dropped).
 */
export function startSync(householdId: string): () => void {
  if (!isSyncConfigured) return () => {}

  // The client arrives asynchronously now that it is a lazy chunk, so the teardown
  // has to cope with a channel that may not exist yet.
  let teardownChannel: (() => void) | null = null
  let teardownAuth: (() => void) | null = null
  let cancelled = false

  const openChannel = async (client: SupabaseClient, isCurrent: () => boolean) => {
    // The login first: a channel opened before it is an anonymous visitor's,
    // which the server accepts and then never tells anything.
    await client.realtime.setAuth()
    if (!isCurrent()) return
    // One subscription per table: a filter only applies to a named table.
    let channel = client.channel(`household:${householdId}`)
    for (const table of TABLES) {
      channel = channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table, filter: `household_id=eq.${householdId}` },
        (change) => {
          void (async () => {
            const row = change.new as Partial<Synced>
            const mark = (await getMeta<Partial<Record<SyncTable, string>>>(watermarksKey(householdId), {}))[table]
            if (!(await receiveLive(table, row, !change.errors?.length))) return
            // An edit made earlier and only sent now: the watermark is past it.
            if (row.updated_at && mark && time(row.updated_at) <= time(mark)) lastReconcile = 0
            // Still a full sync: it brings what the message couldn't, and repairs the week.
            requestSync()
          })()
        },
      )
    }
    // Sent each time the server starts announcing, after a dropped connection
    // too: whatever changed before this moment has to be asked for.
    channel = channel.on('system', {}, (message: { extension?: string; status?: string }) => {
      if (message.extension === 'postgres_changes' && message.status === 'ok') requestSync()
    })
    channel.subscribe()
    teardownChannel = () => void client.removeChannel(channel)
  }

  void getSupabase()!.then((client) => {
    if (cancelled) return
    let user = ''
    const { data } = client.auth.onAuthStateChange((_event, session) => {
      const next = session?.user.id ?? ''
      if (next === user) return
      user = next
      teardownChannel?.()
      teardownChannel = null
      // Not from inside this callback: the auth client is locked while it runs.
      if (next) {
        setTimeout(() => {
          const isCurrent = () => !cancelled && user === next && !teardownChannel
          if (isCurrent()) void openChannel(client, isCurrent).catch((e) => console.warn('[realtime]', e))
        }, 0)
      }
    })
    teardownAuth = () => data.subscription.unsubscribe()
  })

  const onOnline = () => requestSync()
  const onVisible = () => {
    if (document.visibilityState === 'visible') requestSync()
  }
  window.addEventListener('online', onOnline)
  const onOffline = () => emit('offline')
  window.addEventListener('offline', onOffline)
  document.addEventListener('visibilitychange', onVisible)

  void runSync()

  return () => {
    cancelled = true
    teardownAuth?.()
    teardownChannel?.()
    clearTimeout(retryTimer)
    window.removeEventListener('online', onOnline)
    window.removeEventListener('offline', onOffline)
    document.removeEventListener('visibilitychange', onVisible)
  }
}
