import { useMemo } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import type { PhotoChoice } from '../db/photoChoices'
import { dishPhotoUrl } from '../db/photos'
import type { Dish, HouseholdSettings } from '../types'
import { DishPicture } from './DishArt'
import { Sheet } from './ui'

export interface PhotoChoiceRow {
  dish: Dish
  use: PhotoChoice['use']
  mineUrl: string
  sharedUrl: string
}

/** The dishes with two photos to choose between, in the kind of photo the settings show. */
export function usePhotoChoices(dishes: Dish[], source: HouseholdSettings['photo_source']): PhotoChoiceRow[] {
  const choices = useLiveQuery(() => db.photoChoices.toArray(), [], [] as PhotoChoice[])
  return useMemo(() => {
    const byId = new Map(dishes.map((d) => [d.id, d]))
    return choices
      .flatMap((c) => {
        const dish = byId.get(c.dish_id)
        if (!dish) return []
        const sharedUrl = dishPhotoUrl(dish, { photo_source: source })
        const mineUrl = dishPhotoUrl({ ...dish, ...c.mine }, { photo_source: source })
        if (!sharedUrl || !mineUrl || sharedUrl === mineUrl) return []
        return [{ dish, use: c.use, mineUrl, sharedUrl }]
      })
      .sort((a, b) => a.dish.name.localeCompare(b.dish.name, 'he'))
  }, [choices, dishes, source])
}

export async function choosePhotos(rows: PhotoChoiceRow[], use: 'mine' | 'shared'): Promise<void> {
  await db.photoChoices.where('dish_id').anyOf(rows.map((r) => r.dish.id)).modify({ use })
}

/** Both photos of one dish, side by side; the one with the ring is the one shown. */
export function PhotoPair({ row }: { row: PhotoChoiceRow }) {
  return (
    <div className="photo-pair" role="group" aria-label={`תמונה ל${row.dish.name}`}>
      {(
        [
          ['mine', 'שלי', row.mineUrl],
          ['shared', 'של השותף', row.sharedUrl],
        ] as const
      ).map(([value, label, url]) => (
        <button
          key={value}
          type="button"
          className="photo-pair__btn"
          aria-pressed={(row.use ?? 'shared') === value}
          onClick={() => void choosePhotos([row], value)}
        >
          <DishPicture className="photo-pair__img" name={row.dish.name} imageUrl={url} />
          <span>{label}</span>
        </button>
      ))}
    </div>
  )
}

export function PhotoChoiceSheet({ rows, onClose }: { rows: PhotoChoiceRow[]; onClose: () => void }) {
  return (
    <Sheet title="איזו תמונה להציג?" onClose={onClose}>
      <p className="field__hint">הבחירה היא רק במכשיר הזה. אצל השותף לא ישתנה כלום.</p>
      <div className="row" style={{ gap: 8, margin: '12px 0' }}>
        <button className="btn btn--ghost" style={{ flex: 1 }} onClick={() => void choosePhotos(rows, 'mine')}>
          הכל שלי
        </button>
        <button className="btn btn--ghost" style={{ flex: 1 }} onClick={() => void choosePhotos(rows, 'shared')}>
          הכל של השותף
        </button>
      </div>
      {rows.map((row) => (
        <div key={row.dish.id} className="card">
          <div>{row.dish.name}</div>
          <PhotoPair row={row} />
        </div>
      ))}
      <button className="btn btn--primary btn--block" onClick={() => void choosePhotos(rows.filter((r) => !r.use), 'shared').then(onClose)}>
        סיום
      </button>
    </Sheet>
  )
}
