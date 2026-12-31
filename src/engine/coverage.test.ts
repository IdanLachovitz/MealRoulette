import { expect, it } from 'vitest'
import { coverLimit } from './coverage'
import type { DayRole } from '../types'

const week = (roles: Partial<Record<number, DayRole>> = {}) =>
  Array.from({ length: 7 }, (_, i) => ({ date: `2026-08-${23 + i}`, role: roles[i] ?? ('empty' as DayRole) }))

it('stops at the end of the week, and never passes four days', () => {
  expect(coverLimit('2026-08-23', week())).toBe(4)
  expect(coverLimit('2026-08-27', week())).toBe(3)
  expect(coverLimit('2026-08-29', week())).toBe(1)
})

it('passes over days marked "not cooking"', () => {
  expect(coverLimit('2026-08-27', week({ 5: 'none' }))).toBe(2)
})
