import { useMemo } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import type { PhotoChoice } from '../db/photoChoices'
import { dishPhotoUrl } from '../db/photos'
import type { Dish, HouseholdSettings } from '../types'
import { DishPicture } from './DishArt'
import { GlassSegmented } from './GlassSegmented'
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

const SIDES: { value: 'mine' | 'shared'; label: string }[] = [
  { value: 'mine', label: 'שלי' },
  { value: 'shared', label: 'של השותף' },
]

/** Whose photo of this dish to show. The dish's own picture beside it changes at once, so it needs no previews. */
export function PhotoSwitch({ row }: { row: PhotoChoiceRow }) {
  return (
    <GlassSegmented
      small
      label={`איזו תמונה להציג ל${row.dish.name}, רק במכשיר הזה`}
      value={row.use ?? 'shared'}
      options={SIDES}
      onChange={(use) => void choosePhotos([row], use)}
    />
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
      <div className="photo-tiles">
        {rows.map((row) => (
          <div key={row.dish.id} className="photo-tiles__item glass">
            <div className="shot-choice">
              <DishPicture
                className="photo-tiles__img"
                name={row.dish.name}
                imageUrl={row.use === 'mine' ? row.mineUrl : row.sharedUrl}
              />
              <PhotoSwitch row={row} />
            </div>
            <div className="photo-tiles__name">{row.dish.name}</div>
          </div>
        ))}
      </div>
      <button className="btn btn--primary btn--block" onClick={() => void choosePhotos(rows.filter((r) => !r.use), 'shared').then(onClose)}>
        סיום
      </button>
    </Sheet>
  )
}
