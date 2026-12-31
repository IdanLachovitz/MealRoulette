import { dishOffer } from '../engine/offer'
import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { alive } from '../db/repo'
import { CoverDaysChips, Sheet, EmptyState, TimeFilterButton } from '../components/ui'
import { DishRow } from '../components/DishRow'
import { Icon } from '../components/Icon'
import { dishPhotoUrl } from '../db/photos'
import { coverLimit } from '../engine/coverage'
import { dayName, dayOfMonth } from '../engine/dates'
import { passesTimeFilter } from '../engine/planner'
import { matchesSearch } from '../engine/search'
import { assignToDay, logCooked, snapshotWeek, undoSince } from '../services/week'
import { QuickAddDish } from './QuickAddDish'
import type { DaySlot, Dish, HouseholdSettings, TimeFilter, WeekPlan } from '../types'

/**
 * Manually choosing a dish for a specific day, instead of only ever spinning
 * the wheel — the direct-pick path alongside the roulette (not a replacement
 * for it: "I already know what I'm making Tuesday" is a common, ordinary case
 * the wheel shouldn't stand in the way of).
 */
export function PickDishSheet({
  householdId,
  plan,
  days,
  date,
  logging = false,
  settings,
  onClose,
  onBack,
  onAssigned,
}: {
  householdId: string
  plan: WeekPlan
  /** The week's days, for how many are left to cover from this one. */
  days: DaySlot[]
  date: string
  /** The day has passed: the dish is written down as made, not planned. */
  logging?: boolean
  settings: HouseholdSettings
  onClose: () => void
  /** Back from the dish list to whatever opened it (see Sheet's onBack). */
  onBack?: () => void
  /** `undo` puts the week back as it was, including a dish this one replaced. */
  onAssigned: (name: string, undo: () => void) => void
}) {
  const [search, setSearch] = useState('')
  const [favOnly, setFavOnly] = useState(false)
  // Its own filter, starting at "all", not the household's saved one: a limit
  // left on in the library would quietly hide dishes here.
  const [time, setTime] = useState<TimeFilter>({ max: null, min: null })
  const [chosen, setChosen] = useState<Dish | null>(null)
  const [covers, setCovers] = useState(1)
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(false)

  // undefined until read, so "המאגר ריק" never flashes as the sheet opens.
  const dishes = useLiveQuery(
    async () => alive(await db.dishes.where('household_id').equals(householdId).toArray()),
    [householdId],
  )

  const visible = useMemo(() => {
    return (dishes ?? [])
      .filter((d) => dishOffer(d) !== 'off')
      .filter((d) => !favOnly || !!d.is_favorite)
      .filter((d) => passesTimeFilter(d.prep_time_minutes, time))
      .filter((d) => matchesSearch(d, search))
      .sort((a, b) => a.name.localeCompare(b.name, 'he'))
  }, [dishes, search, favOnly, time])
  const filtered = time.max !== null || time.min !== null

  const assign = async (dish: Dish, days: number) => {
    if (busy) return
    setBusy(true)
    const before = await snapshotWeek(plan.id)
    if (logging) await logCooked(householdId, plan, date, dish, settings)
    else
      await assignToDay(
        householdId,
        plan,
        date,
        { source_type: 'dish', dish_id: dish.id, minutes: dish.prep_time_minutes },
        settings,
        days,
      )
    const undo = await undoSince(before)
    onAssigned(dish.name, () => void undo())
    onClose()
  }

  if (adding) {
    return (
      <Sheet title="מנה חדשה" onClose={onClose} onBack={() => setAdding(false)}>
        <QuickAddDish
          householdId={householdId}
          dishOnly
          initialName={search.trim()}
          submitLabel={logging ? `שמירה ורישום ב${dayName(date)}` : `שמירה ושיבוץ ל${dayName(date)}`}
          // A new dish covers one day (blankDish's max_cover_days), so the
          // "how many days" step would offer a single choice — skip it and
          // put the dish on the day the picker was opened for.
          onDone={(created) => (created ? void assign(created, 1) : setAdding(false))}
        />
      </Sheet>
    )
  }

  // Back to the list, with the search kept, so a mis-tapped dish is one tap
  // away from the right one.
  const backToList = () => {
    setChosen(null)
    setCovers(1)
  }

  if (chosen) {
    return (
      <Sheet title="שיבוץ ידני" onClose={onClose} onBack={backToList}>
        <p className="muted" style={{ marginTop: 0 }}>
          {dayName(date)} {dayOfMonth(date)} · {chosen.name}
        </p>

        <div className="field">
          <span className="label">כמה ימים המנה הזו תכסה?</span>
          <CoverDaysChips value={covers} max={chosen.max_cover_days} fits={coverLimit(date, days)} onChange={setCovers} />
        </div>

        <div className="row">
          <button className="btn btn--ghost" style={{ flex: 1 }} onClick={backToList}>
            בחירה אחרת
          </button>
          <button
            className="btn btn--primary"
            style={{ flex: 2 }}
            disabled={busy}
            onClick={() => void assign(chosen, covers)}
          >
            שיבוץ ל{dayName(date)}
          </button>
        </div>
      </Sheet>
    )
  }

  return (
    <Sheet title={logging ? `מה בישלנו ב${dayName(date)}?` : `מה מבשלים ב${dayName(date)}?`} onClose={onClose} onBack={onBack}>
      {/* Laid out like the library: search and time on one row, tabs under
          it, then the dishes with their photos (DishRow). */}
      <div className="library-bar">
        <label className="search glass">
          <Icon name="search" size={22} />
          <input
            type="search"
            aria-label="חיפוש במאגר"
            // Straight into typing with a mouse and keyboard. Not on a phone:
            // there the keyboard sprang up over half the sheet the moment it
            // opened, before anyone had asked to search.
            autoFocus={window.matchMedia('(pointer: fine)').matches}
            value={search}
            placeholder="חיפוש מנה"
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <TimeFilterButton value={time} onChange={setTime} />
        {/* The dish for this day isn't in the library yet — add it here and
            it goes straight onto the day, instead of a detour through the
            library tab and back. */}
        <button
          className="btn btn--primary btn--icon"
          style={{ width: 48, height: 48 }}
          aria-label="מנה חדשה"
          title="מנה חדשה"
          onClick={() => setAdding(true)}
        >
          <Icon name="add" size={22} />
        </button>
      </div>

      <div className="chips chips--fit" role="tablist">
        {[false, true].map((fav) => (
          <button
            key={String(fav)}
            type="button"
            role="tab"
            className="chip"
            aria-selected={favOnly === fav}
            onClick={() => setFavOnly(fav)}
          >
            {fav ? 'מועדפות' : 'כל המנות'}
          </button>
        ))}
      </div>

      {/* A steady height, so the sheet doesn't drop down the screen as a
          search narrows the list to a dish or two. */}
      <div style={{ minHeight: 'min(45vh, 360px)' }}>
      {dishes === undefined ? null : visible.length === 0 ? (
        <EmptyState
          icon="🍲"
          title={
            search
              ? 'אין התאמות לחיפוש'
              : filtered
                ? 'אין מנות בזמן הכנה כזה'
                : favOnly
                  ? 'אין עדיין מנות מועדפות'
                  : 'המאגר ריק'
          }
          body={
            search
              ? 'נסה שם אחר, או הוסף אותה כמנה חדשה.'
              : filtered
                ? 'בחר זמן הכנה אחר, או הוסף מנה חדשה.'
                : favOnly
                  ? 'לחץ על הלב שליד מנה כדי לסמן אותה כמועדפת.'
                  : 'אין עדיין מנות במאגר.'
          }
          action={
            <button className="btn btn--primary" onClick={() => setAdding(true)}>
              {search.trim() ? `הוספת "${search.trim()}"` : 'הוספת מנה'}
            </button>
          }
        />
      ) : (
        <ul className="dish-list dish-list--pick">
          {visible.map((dish) => (
            <DishRow
              key={dish.id}
              dish={dish}
              imageUrl={dishPhotoUrl(dish, settings)}
              // Nothing more to ask about a meal that's been made.
              onOpen={() => (logging ? void assign(dish, 1) : setChosen(dish))}
            />
          ))}
        </ul>
      )}
      </div>
    </Sheet>
  )
}
