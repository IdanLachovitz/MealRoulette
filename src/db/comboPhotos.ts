/**
 * The pictures of roulette meals this phone has drawn (services/comboPhotos.ts),
 * so that opening the app doesn't draw them again. Never synced: every phone
 * can draw its own from the parts.
 */
import { db } from './db'

export interface ComboPhotoRow {
  /** comboPhotoKey of its foods. */
  key: string
  light: Blob
  dark: Blob
  /** The foods that are on it: one still without a picture is left out. */
  foods: string[]
  used_at: number
}

/** How many are kept. Both themes come to about 180 KB, so some 7 MB at most. */
export const KEPT_COMBO_PHOTOS = 40

export async function readComboPhoto(key: string): Promise<ComboPhotoRow | undefined> {
  const row = await db.comboPhotos.get(key)
  if (row) await db.comboPhotos.update(key, { used_at: Date.now() })
  return row
}

/** Keeps a picture, and lets go of those not looked at for longest. */
export async function keepComboPhoto(row: Omit<ComboPhotoRow, 'used_at'>): Promise<void> {
  await db.transaction('rw', db.comboPhotos, async () => {
    await db.comboPhotos.put({ ...row, used_at: Date.now() })
    const extra = (await db.comboPhotos.count()) - KEPT_COMBO_PHOTOS
    if (extra <= 0) return
    const oldest = await db.comboPhotos.orderBy('used_at').limit(extra).primaryKeys()
    await db.comboPhotos.bulkDelete(oldest)
  })
}
