import type { SupabaseClient } from '@supabase/supabase-js'
import type { Synced } from '../types'

// For the tests only; nothing in the app imports it.
/** Just enough of a Supabase table: filters, ordering, paging, and an upsert that can refuse. */
export class FakeServer {
  tables = new Map<string, Map<string, Synced>>()
  refuse: (table: string, row: Synced) => { code: string; message: string } | null = () => null
  /** Runs between a phone's check and its write: the gap another phone's write can land in. */
  beforeUpsert: (table: string) => void = () => {}
  /** Server functions: none succeed unless a test says what they do. */
  rpc: (name: string, args: Record<string, unknown>) => Promise<{ data?: unknown; error: unknown }> = async () => ({ error: { message: 'no such function' } })
  table(name: string) {
    if (!this.tables.has(name)) this.tables.set(name, new Map())
    return this.tables.get(name)!
  }
  client(): SupabaseClient {
    const from = (name: string) => ({
      upsert: async (rows: Synced[], options?: { ignoreDuplicates?: boolean }) => {
        this.beforeUpsert(name)
        const error = rows.map((r) => this.refuse(name, r)).find(Boolean) ?? null
        if (!error) {
          for (const r of rows) {
            if (options?.ignoreDuplicates && this.table(name).has(r.id)) continue
            // Postgres hands the same moment back written its own way.
            this.table(name).set(r.id, { ...r, updated_at: r.updated_at.replace('Z', '+00:00') })
          }
        }
        return { error }
      },
      select: () => {
        let rows = [...this.table(name).values()]
        const query = {
          eq: (key: string, v: string) => ((rows = rows.filter((r) => (r as unknown as Record<string, unknown>)[key] === v)), query),
          in: (_: string, ids: string[]) => ((rows = rows.filter((r) => ids.includes(r.id))), query),
          gt: (_: string, v: string) => ((rows = rows.filter((r) => Date.parse(r.updated_at) > Date.parse(v))), query),
          order: (key: 'id' | 'updated_at') => {
            if (key === 'updated_at') rows.sort((a, b) => a.updated_at.localeCompare(b.updated_at) || a.id.localeCompare(b.id))
            else if (!query.sorted) rows.sort((a, b) => a.id.localeCompare(b.id))
            query.sorted = true
            return query
          },
          sorted: false,
          range: (a: number, b: number) => ((rows = rows.slice(a, b + 1)), query),
          then: (done: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(done),
        }
        return query
      },
    })
    return { from, rpc: this.rpc } as unknown as SupabaseClient
  }
}
