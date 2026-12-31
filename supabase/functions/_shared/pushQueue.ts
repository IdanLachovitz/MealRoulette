// Sending what has come due, and what to do when a send fails. Pure, with the
// database and the push service passed in, so src/sync/functions.test.ts can test it.

export interface DueRow {
  id: string
  endpoint: string
  kind: 'daily' | 'timer'
  tag: string
  /** When to send it; moved ahead when a failed one is put back. */
  fire_at: string
  title: string
  body: string
  /** Failed tries so far. */
  attempts: number
  /** When it was meant to go out, once fire_at has moved. */
  first_fire_at: string | null
}
export interface Subscription {
  endpoint: string
  p256dh: string
  auth: string
}

export interface PushDeps {
  /** Takes the due messages out of the queue: each goes to exactly one run. Throws on failure. */
  claim(): Promise<DueRow[]>
  /** Throws on failure. */
  subscriptions(endpoints: string[]): Promise<Subscription[]>
  /** Throws an error with `statusCode` when the push service answered with one. */
  send(sub: Subscription, row: DueRow): Promise<unknown>
  /** Throws on failure. */
  putBack(row: DueRow): Promise<void>
  forget(endpoint: string): Promise<void>
}

// A message more than this late (the cron was down, say) is dropped, not sent:
// "the rice is ready" an hour later only confuses.
export const STALE_MS = 60 * 60_000
/** The wait before each new try; after the last one the message is dropped. */
export const RETRY_MS = [30_000, 60_000, 120_000, 240_000]

const meantFor = (row: DueRow) => Date.parse(row.first_fire_at ?? row.fire_at)

/** The message for its next try, or null when it has had them all or would be stale by then. */
export function nextTry(row: DueRow, now: number, waitMs = 0): DueRow | null {
  const delay = RETRY_MS[row.attempts]
  if (delay === undefined) return null
  const at = now + Math.max(delay, waitMs)
  if (at - meantFor(row) > STALE_MS) return null
  return {
    ...row,
    attempts: row.attempts + 1,
    first_fire_at: row.first_fire_at ?? row.fire_at,
    fire_at: new Date(at).toISOString(),
  }
}

interface SendError {
  statusCode?: number
  headers?: Record<string, string | undefined>
}

/** Too many requests, trouble at the push service, or no answer at all: worth another try. */
const temporary = (status: number | undefined) => status === undefined || status === 429 || status >= 500

const reason = (e: unknown) => (e instanceof Error ? e.message : String((e as { message?: unknown } | null)?.message ?? e))

export async function sendDue(
  deps: PushDeps,
  now: () => number = Date.now,
): Promise<{ sent: number; retrying: number; dropped: number; failures: string[] }> {
  // Claimed by taking them out: if two cron runs overlap, each message goes to
  // one of them, so nothing is sent twice. Only one that failed goes back.
  const rows = await deps.claim()
  const result = { sent: 0, retrying: 0, dropped: 0, failures: [] as string[] }
  if (rows.length === 0) return result
  // Why each send failed, returned to pg_cron — it lands in net._http_response,
  // the one place to look when a notification never arrived.
  const fail = (e: unknown, status?: number) => result.failures.push(`${status ?? '-'} ${reason(e)}`.slice(0, 200))

  const retry = async (row: DueRow, waitMs = 0) => {
    const next = nextTry(row, now(), waitMs)
    if (!next) {
      result.dropped++
      return
    }
    try {
      await deps.putBack(next)
      result.retrying++
    } catch (e) {
      result.dropped++
      fail(e)
    }
  }

  const live = rows.filter((row) => now() - meantFor(row) <= STALE_MS)
  result.dropped += rows.length - live.length
  if (live.length === 0) return result

  let subs: Map<string, Subscription>
  try {
    const found = await deps.subscriptions([...new Set(live.map((r) => r.endpoint))])
    subs = new Map(found.map((s) => [s.endpoint, s]))
  } catch (e) {
    // Not knowing the phones isn't the same as the phones being gone.
    fail(e)
    await Promise.all(live.map((row) => retry(row)))
    return result
  }

  await Promise.all(
    live.map(async (row) => {
      const sub = subs.get(row.endpoint)
      if (!sub) {
        result.dropped++
        return
      }
      try {
        await deps.send(sub, row)
        result.sent++
        return
      } catch (e) {
        const { statusCode: status, headers } = (e ?? {}) as SendError
        fail(e, status)
        if (temporary(status)) return retry(row, (Number(headers?.['retry-after']) || 0) * 1000)
        result.dropped++
        // 404/410: the phone unsubscribed or the app was removed — forget it,
        // along with anything else queued for it.
        if (status === 404 || status === 410) await deps.forget(row.endpoint)
      }
    }),
  )
  return result
}
