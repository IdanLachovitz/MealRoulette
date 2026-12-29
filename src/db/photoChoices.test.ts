import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, setMeta } from './db'
import { offerEarlierPhotos, USER_ID_KEY } from './photoChoices'
import { dishPhotoUrl } from './photos'
import { save } from './repo'
import { blankDish } from './seed'
import { applyRemote } from '../sync/sync'
import type { Dish } from '../types'

const dish = (extra: Partial<Dish> = {}): Dish => ({
  ...blankDish('home', 'לזניה', 30), id: 'd', image_url: 'data:mine', updated_at: '2026-12-01T10:00:00Z', ...extra,
})
const arrives = (extra: Partial<Dish>) => applyRemote('dishes', [dish({ updated_at: '2026-12-02T10:00:00Z', ...extra })])
const choice = () => db.photoChoices.get('d')

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  await setMeta(USER_ID_KEY, 'me')
  await db.dishes.put(dish())
})

describe("a partner's new photo", () => {
  it('keeps the one it replaced, undecided', async () => {
    await arrives({ image_url: 'data:theirs', photo_by: 'partner' })
    expect(await choice()).toMatchObject({ mine: { image_url: 'data:mine' }, use: null })
    expect((await db.dishes.get('d'))!.image_url).toBe('data:theirs')
  })

  it("still offers my own after the partner changes it again", async () => {
    await arrives({ image_url: 'data:theirs', photo_by: 'partner' })
    await arrives({ image_url: 'data:theirs2', photo_by: 'partner', updated_at: '2026-12-03T10:00:00Z' })
    expect(await choice()).toMatchObject({ mine: { image_url: 'data:mine' } })
  })

  it('asks nothing when I changed it on another device, or when another detail changed', async () => {
    await arrives({ image_url: 'data:desktop', photo_by: 'me' })
    expect(await choice()).toBeUndefined()
    await arrives({ image_url: 'data:desktop', photo_by: 'partner', name: 'לזניה טובה', updated_at: '2026-12-03T10:00:00Z' })
    expect(await choice()).toBeUndefined()
  })

  it('shows the chosen one on this phone only', () => {
    const shared = dish({ image_url: 'data:theirs' })
    expect(dishPhotoUrl(shared, { photo_source: 'ai', my_photos: { d: { image_url: 'data:mine' } } })).toBe('data:mine')
    expect(dishPhotoUrl(shared, { photo_source: 'ai', my_photos: {} })).toBe('data:theirs')
  })
})

describe('changing a photo here', () => {
  it("is marked as mine and settles the choice; other edits leave both alone", async () => {
    await arrives({ image_url: 'data:theirs', photo_by: 'partner' })
    await save('dishes', { ...(await db.dishes.get('d'))!, is_favorite: true })
    expect((await db.dishes.get('d'))!.photo_by).toBe('partner')
    expect(await choice()).toBeDefined()
    await save('dishes', { ...(await db.dishes.get('d'))!, image_url: 'data:new' })
    expect((await db.dishes.get('d'))!.photo_by).toBe('me')
    expect(await choice()).toBeUndefined()
  })
})

it('offers the photos of the kitchen this phone had before joining, once', async () => {
  await db.dishes.put(dish({ id: 'new', household_id: 'joined', image_url: 'data:theirs' }))
  await offerEarlierPhotos('joined')
  expect(await db.photoChoices.get('new')).toMatchObject({ mine: { image_url: 'data:mine' }, use: null })
  await db.photoChoices.clear()
  await offerEarlierPhotos('joined')
  expect(await db.photoChoices.count()).toBe(0)
})
