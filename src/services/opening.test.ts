import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../db/db'
import { createHousehold } from '../db/seed'
import { opening, readHousehold } from './opening'
import type { HouseholdRead } from './opening'

/** Which screen App.tsx shows for it. */
const screen = (id: string | null | undefined, read: HouseholdRead | undefined, photosRead = true) => {
  const { ready, household } = opening(id, read, photosRead)
  return !ready ? 'empty' : household ? household.name : 'welcome'
}

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
})

describe('opening the app', () => {
  it('never shows the welcome screen to someone who has a kitchen', async () => {
    const { id } = await createHousehold('הבית')
    const before = await readHousehold(undefined)
    expect(before).toBeUndefined()
    expect(screen(undefined, before)).toBe('empty')
    // The id is known and its row is still being read: this was the flash.
    expect(screen(id, before)).toBe('empty')
    expect(screen(id, await readHousehold(id))).toBe('הבית')
  })

  it('shows a new user the welcome screen without waiting for any read', () => {
    expect(screen(null, undefined, false)).toBe('welcome')
  })

  it('shows the welcome screen when the read found no kitchen under the id', async () => {
    expect(screen('gone', undefined)).toBe('empty')
    expect(screen('gone', await readHousehold('gone'))).toBe('welcome')
  })

  it('goes from the welcome screen straight to the kitchen, with no empty screen between', async () => {
    const none = await readHousehold(null)
    const { id } = await createHousehold('חדש')
    expect(screen(id, none)).toBe('welcome')
    expect(screen(id, await readHousehold(id))).toBe('חדש')
  })

  it('keeps the old kitchen up until the joined one is read', async () => {
    const mine = await readHousehold((await createHousehold('שלי')).id)
    const { id } = await createHousehold('של השותף')
    expect(screen(id, mine)).toBe('שלי')
    expect(screen(id, await readHousehold(id))).toBe('של השותף')
  })

  it('waits for the photos chosen on this phone, and comes with the saved settings', async () => {
    const { id } = await createHousehold('הבית', 5)
    const read = await readHousehold(id)
    expect(screen(id, read, false)).toBe('empty')
    expect(opening(id, read, true).household?.settings.default_diners).toBe(5)
  })
})
