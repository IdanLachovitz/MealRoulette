// Supabase Edge Function (Deno) — Web Push for the 18:00 cooking reminder
// and cooking-mode timers. The phone decides what to send and when (see
// src/sync/push.ts); this function stores it and, when pg_cron wakes it
// (supabase/schema.sql), sends whatever has come due.
//
// Actions, all POST { action, ... }:
//   subscribe   { subscription }         — remember this phone's push endpoint
//   unsubscribe { endpoint }             — forget it, and everything queued for it
//   schedule    { endpoint, reminders }  — replace the phone's daily reminders
//   timer       { endpoint, id, fire_at, title, body } — queue one timer
//   cancel      { endpoint, id }         — drop a timer before it goes off
//   send                                 — pg_cron only (x-cron-secret header)
//
// A phone is known only by its endpoint, an unguessable URL from Apple's or
// Google's push service, so there's no login: knowing the endpoint is the
// permission. Endpoints are checked against the real push services so this
// can't be used to POST at arbitrary URLs.
//
// Deploy: supabase functions deploy push --no-verify-jwt
//   (pg_cron calls it without a user JWT; the cron secret guards `send`.)
// Secrets used: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, PUSH_CRON_SECRET
//   (SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.)

import webpush from 'npm:web-push@3.6.7'
import { createClient } from 'npm:@supabase/supabase-js@2.45.4'
import { sendDue, type DueRow, type PushDeps, type Subscription } from '../_shared/pushQueue.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^[a-z0-9-]+\.push\.apple\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^[a-z0-9-]+\.push\.services\.mozilla\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/,
]
// Caps per phone, so a misbehaving client can't fill the table.
const MAX_DAILY = 14
const MAX_TIMERS = 20

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function validEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== 'string' || endpoint.length > 1000) return false
  try {
    const url = new URL(endpoint)
    return url.protocol === 'https:' && PUSH_HOSTS.some((re) => re.test(url.hostname))
  } catch {
    return false
  }
}

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')
const validTime = (v: unknown) => typeof v === 'string' && !Number.isNaN(Date.parse(v))

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  })

  try {
    const body = await req.json()

    switch (body.action) {
      case 'subscribe': {
        const sub = body.subscription
        if (!validEndpoint(sub?.endpoint) || !sub.keys?.p256dh || !sub.keys?.auth) {
          return json({ error: 'bad subscription' }, 400)
        }
        const { error } = await db.from('push_subscriptions').upsert({
          endpoint: sub.endpoint,
          p256dh: text(sub.keys.p256dh, 200),
          auth: text(sub.keys.auth, 100),
          updated_at: new Date().toISOString(),
        })
        if (error) throw error
        return json({ ok: true })
      }

      case 'unsubscribe': {
        if (!validEndpoint(body.endpoint)) return json({ error: 'bad endpoint' }, 400)
        await db.from('push_subscriptions').delete().eq('endpoint', body.endpoint)
        return json({ ok: true })
      }

      case 'schedule': {
        if (!validEndpoint(body.endpoint) || !Array.isArray(body.reminders)) {
          return json({ error: 'bad request' }, 400)
        }
        const rows = body.reminders
          .filter((r: Record<string, unknown>) => validTime(r?.fire_at))
          .slice(0, MAX_DAILY)
          .map((r: Record<string, unknown>) => ({
            endpoint: body.endpoint,
            kind: 'daily',
            tag: text(r.tag, 60) || 'daily',
            fire_at: r.fire_at,
            title: text(r.title, 120),
            body: text(r.body, 300),
          }))
        const { error: delError } = await db
          .from('push_messages')
          .delete()
          .eq('endpoint', body.endpoint)
          .eq('kind', 'daily')
        if (delError) throw delError
        if (rows.length > 0) {
          // Fails with a foreign-key error if the phone was never subscribed
          // (or was dropped as expired) — the client re-subscribes on that.
          const { error } = await db.from('push_messages').insert(rows)
          if (error) return json({ error: 'not subscribed' }, 409)
        }
        return json({ ok: true, scheduled: rows.length })
      }

      case 'timer': {
        if (!validEndpoint(body.endpoint) || typeof body.id !== 'string' || !validTime(body.fire_at)) {
          return json({ error: 'bad request' }, 400)
        }
        const { count } = await db
          .from('push_messages')
          .select('id', { count: 'exact', head: true })
          .eq('endpoint', body.endpoint)
          .eq('kind', 'timer')
        if ((count ?? 0) >= MAX_TIMERS) return json({ error: 'too many timers' }, 429)
        const { error } = await db.from('push_messages').insert({
          id: body.id,
          endpoint: body.endpoint,
          kind: 'timer',
          tag: `timer-${body.id}`,
          fire_at: body.fire_at,
          title: text(body.title, 120),
          body: text(body.body, 300),
        })
        if (error) return json({ error: 'not subscribed' }, 409)
        return json({ ok: true })
      }

      case 'cancel': {
        if (!validEndpoint(body.endpoint) || typeof body.id !== 'string') {
          return json({ error: 'bad request' }, 400)
        }
        await db.from('push_messages').delete().eq('id', body.id).eq('endpoint', body.endpoint)
        return json({ ok: true })
      }

      case 'send': {
        const secret = Deno.env.get('PUSH_CRON_SECRET')
        if (!secret || req.headers.get('x-cron-secret') !== secret) {
          return json({ error: 'forbidden' }, 403)
        }
        return json(await sendDue(queue(db)))
      }

      default:
        return json({ error: 'unknown action' }, 400)
    }
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500)
  }
})

/** The queue as sendDue (_shared/pushQueue.ts) works with it: the two tables and the push service. */
// deno-lint-ignore no-explicit-any
function queue(db: any): PushDeps {
  webpush.setVapidDetails(
    'https://idanlachovitz.github.io/MealRoulette/',
    Deno.env.get('VAPID_PUBLIC_KEY')!,
    Deno.env.get('VAPID_PRIVATE_KEY')!,
  )
  return {
    async claim() {
      const { data, error } = await db
        .from('push_messages')
        .delete()
        .lte('fire_at', new Date(Date.now() - 5_000).toISOString())
        .select('id, endpoint, kind, tag, fire_at, title, body, attempts, first_fire_at')
      if (error) throw error
      return (data ?? []) as DueRow[]
    },
    async subscriptions(endpoints) {
      const { data, error } = await db
        .from('push_subscriptions')
        .select('endpoint, p256dh, auth')
        .in('endpoint', endpoints)
      if (error) throw error
      return (data ?? []) as Subscription[]
    },
    send: (sub, row) =>
      webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify({ title: row.title, body: row.body, tag: row.tag }),
        { TTL: row.kind === 'timer' ? 600 : 3 * 3600, urgency: 'high' },
      ),
    // Under its own id, so a timer cancelled while it waits is still found.
    async putBack(row) {
      const { error } = await db.from('push_messages').insert(row)
      if (error) throw error
    },
    async forget(endpoint) {
      await db.from('push_subscriptions').delete().eq('endpoint', endpoint)
    },
  }
}
