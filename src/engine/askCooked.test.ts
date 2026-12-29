import { describe, expect, it } from 'vitest'
import { askKey, cooksToAskAbout } from './askCooked'
import type { CookSession } from '../types'

const TODAY = '2026-10-07'
const cook = (id: string, cook_date: string, extra: Partial<CookSession> = {}) =>
  ({ id, cook_date, is_cooked: false, deleted_at: null, ...extra }) as CookSession

const ids = (sessions: CookSession[], saidNo: string[] = []) =>
  cooksToAskAbout(sessions, saidNo, TODAY).map((s) => s.id)

describe('cooksToAskAbout', () => {
  it('asks only once the day has passed, the latest first', () => {
    expect(
      ids([cook('sun', '2026-10-04'), cook('tue', '2026-10-06'), cook('today', TODAY), cook('next', '2026-10-08')]),
    ).toEqual(['tue', 'sun'])
  })

  it('leaves out what is already marked, taken off the week, or a week old', () => {
    expect(
      ids([
        cook('made', '2026-10-06', { is_cooked: true }),
        cook('gone', '2026-10-06', { deleted_at: '2026-10-06T10:00:00Z' }),
        cook('week', '2026-09-30'),
        cook('old', '2026-09-29'),
      ]),
    ).toEqual(['week'])
  })

  it('takes a no for an answer, until the dish is moved to another day', () => {
    const s = cook('s', '2026-10-05')
    expect(ids([s], [askKey(s)])).toEqual([])
    expect(ids([{ ...s, cook_date: '2026-10-06' }], [askKey(s)])).toEqual(['s'])
  })
})
