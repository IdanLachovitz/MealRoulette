import { seedFrom } from '../engine/rng'

/**
 * An id worked out from what a row *is* rather than drawn at random, in the
 * shape Postgres accepts for a uuid column.
 *
 * Rows that any phone may create by itself (this week's plan, its seven days,
 * an automatic shopping line) get one of these. With random ids, two phones,
 * or two screens loading at the same moment, each made their own copy of the
 * same week, and the planner could fill one while the shopping list read the
 * other. With these they make the same row, and sync has nothing to merge.
 */
export function stableId(...parts: string[]): string {
  const input = parts.join('\u0000')
  const hex = [1, 2, 3, 4]
    .map((salt) => seedFrom(`${salt}:${input}`).toString(16).padStart(8, '0'))
    .join('')
  // Version 8 ("custom") and the standard variant bits, so it's a valid uuid.
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `8${hex.slice(13, 16)}`,
    `a${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-')
}
