import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../db/db'
import { importSeedLibrary } from '../db/seed'
import { exportLibrary, importBackup, readBackup } from './backup'

beforeEach(() => Promise.all(db.tables.map((t) => t.clear())))

describe('library backup', () => {
  it('comes back whole into an empty kitchen, and adds nothing the second time', async () => {
    const added = await importSeedLibrary('one')
    const file = JSON.stringify(await exportLibrary('one'))
    const back = await importBackup(file, 'two')
    expect(back).toEqual({ dishes: added.dishes, components: added.components, skipped: 0 })
    const strip = (rows: object[]) =>
      rows
        .map((r) => ({ ...r, id: '', household_id: '', updated_at: '' }) as { name?: string })
        .sort((a, b) => a.name!.localeCompare(b.name!))
    expect(strip((await exportLibrary('two')).dishes)).toEqual(strip((await exportLibrary('one')).dishes))
    expect(await importBackup(file, 'two')).toMatchObject({ dishes: 0, components: 0 })
  })

  it('drops what the server has no column for, and values it would refuse', () => {
    const { dishes } = readBackup(
      JSON.stringify({
        dishes: [
          {
            name: ' מרק ', extra: 1, id: 'x', household_id: 'someone else', base_servings: 2.5, fixed_servings: 0,
            image_url: 'https://example.com/track.png',
            real_photo: { image_url: 'data:image/jpeg;base64,AA', license: 'by', landing: 'https://example.org/p', creator: 'א', junk: 1 },
            ingredients: [{ name: 'גזר', unit: 'חבילה', aisle: '?' }, { quantity: 1 }],
          },
          { name: '' },
        ],
      }),
      'home',
    )
    expect(dishes).toHaveLength(1)
    expect(dishes[0]).toMatchObject({ name: 'מרק', household_id: 'home', base_servings: 3, fixed_servings: 1, image_url: null })
    expect(dishes[0]).not.toHaveProperty('extra')
    expect(dishes[0].real_photo).toMatchObject({ license: 'by', creator: 'א', license_url: null })
    expect(dishes[0].real_photo).not.toHaveProperty('junk')
    expect(dishes[0].id).not.toBe('x')
    expect(dishes[0].ingredients).toEqual([
      { name: 'גזר', quantity: null, unit: null, is_scalable: true, aisle: 'אחר' },
    ])
  })

  it('says so when the file is something else', () => {
    expect(() => readBackup('hello', 'home')).toThrow('זה לא קובץ גיבוי תקין')
    expect(() => readBackup('{"a":1}', 'home')).toThrow('אין בקובץ הזה')
  })
})
