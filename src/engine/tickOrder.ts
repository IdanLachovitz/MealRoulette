/**
 * FR-7.7 — ticked lines sink to the end of their aisle, but not at the moment of
 * the tick: the next line used to jump under the finger, and a double tap ticked
 * it too. The list is ordered by the ticks as they were when it last came to
 * rest (`settled`), and comes to rest again once nothing was ticked for
 * SETTLE_MS. The ticks themselves show at once.
 *
 * Pure, so the rule is unit-tested without the screen.
 */
import type { ShoppingItem } from '../types'

export const SETTLE_MS = 600

type Line = Pick<ShoppingItem, 'id' | 'name' | 'is_checked'>
/** What each line's tick was when the list last came to rest. */
export type Settled = ReadonlyMap<string, boolean>

export function settle(items: Line[]): Settled {
  return new Map(items.map((i) => [i.id, i.is_checked]))
}

/** A line that wasn't there yet has nothing to wait for: it goes by its own tick. */
export function byTick<T extends Line>(items: T[], settled: Settled): T[] {
  const ticked = (i: T) => settled.get(i.id) ?? i.is_checked
  return [...items].sort((a, b) =>
    ticked(a) !== ticked(b) ? (ticked(a) ? 1 : -1) : a.name.localeCompare(b.name, 'he'),
  )
}

/**
 * The lines whose place is out of date, as one string. The wait starts over
 * whenever it changes, so nothing moves in the middle of a run of taps, and
 * another write to the list doesn't put it off.
 */
export function waiting(items: Line[], settled: Settled): string {
  return items
    .filter((i) => settled.has(i.id) && settled.get(i.id) !== i.is_checked)
    .map((i) => i.id)
    .sort()
    .join(' ')
}
