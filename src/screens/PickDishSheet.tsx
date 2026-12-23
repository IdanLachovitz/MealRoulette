import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { alive } from '../db/repo'
import { CoverDaysChips, Sheet, EmptyState } from '../components/ui'
import { dayName, dayOfMonth } from '../engine/dates'
import { matchesSearch } from '../engine/search'
import { assignToDay, snapshotWeek, undoSince } from '../services/week'
import { QuickAddDish } from './QuickAddDish'
import type { Dish, HouseholdSettings, WeekPlan } from '../types'

/**
 * Manually choosing a dish for a specific day, instead of only ever spinning
 * the wheel — the direct-pick path alongside the roulette (not a replacement
 * for it: "I already know what I'm making Tuesday" is a common, ordinary case
 * the wheel shouldn't stand in the way of).
 */
export function PickDishSheet({
  householdId,
  plan,
  date,
  settings,
  onClose,
  onBack,
  onAssigned,
}: {
  householdId: string
  plan: WeekPlan
  date: string
  settings: HouseholdSettings
  onClose: () => void
  /** Back from the dish list to whatever opened it (see Sheet's onBack). */
  onBack?: () => void
  /** `undo` puts the week back as it was, including a dish this one replaced. */
  onAssigned: (name: string, undo: () => void) => void
}) {
  const [search, setSearch] = useState('')
  const [chosen, setChosen] = useState<Dish | null>(null)
  const [covers, setCovers] = useState(1)
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(false)

  const dishes = useLiveQuery(
    async () => alive(await db.dishes.where('household_id').equals(householdId).toArray()),
    [householdId],
    [] as Dish[],
  )

  const visible = useMemo(() => {
    return (dishes ?? [])
      .filter((d) => d.is_active && !d.is_excluded)
      .filter((d) => matchesSearch(d, search))
      .sort((a, b) => a.name.localeCompare(b.name, 'he'))
  }, [dishes, search])

  const assign = async (dish: Dish, days: number) => {
    if (busy) return
    setBusy(true)
    const before = await snapshotWeek(plan.id)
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
          submitLabel={`שמירה ושיבוץ ל${dayName(date)}`}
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
          <CoverDaysChips value={covers} max={chosen.max_cover_days} onChange={setCovers} />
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
    <Sheet title={`מה מבשלים ב${dayName(date)}?`} onClose={onClose} onBack={onBack}>
      <div className="row" style={{ marginBottom: 12, gap: 8 }}>
        <input
          className="field__input"
          style={{ flex: 1 }}
          type="search"
          // Straight into typing with a mouse and keyboard. Not on a phone:
          // there the keyboard sprang up over half the sheet the moment it
          // opened, before anyone had asked to search.
          autoFocus={window.matchMedia('(pointer: fine)').matches}
          value={search}
          placeholder="חיפוש במאגר"
          onChange={(e) => setSearch(e.target.value)}
        />
        {/* The dish for this day isn't in the library yet — add it here and
            it goes straight onto the day, instead of a detour through the
            library tab and back. */}
        <button
          className="btn btn--primary"
          aria-label="מנה חדשה"
          title="מנה חדשה"
          onClick={() => setAdding(true)}
        >
          ＋
        </button>
      </div>

      {/* A steady height, so the sheet doesn't drop down the screen as a
          search narrows the list to a dish or two. */}
      <div style={{ minHeight: 'min(45vh, 360px)' }}>
      {visible.length === 0 ? (
        <EmptyState
          icon="🍲"
          title={search ? 'אין התאמות לחיפוש' : 'המאגר ריק'}
          body={search ? 'נסה שם אחר, או הוסף אותה כמנה חדשה.' : 'אין עדיין מנות במאגר.'}
          action={
            <button className="btn btn--primary" onClick={() => setAdding(true)}>
              {search.trim() ? `הוספת "${search.trim()}"` : 'הוספת מנה'}
            </button>
          }
        />
      ) : (
        <div style={{ maxHeight: '55vh', overflowY: 'auto' }}>
          {visible.map((dish) => (
            <button key={dish.id} className="list-row" onClick={() => setChosen(dish)}>
              <span className="list-row__name">{dish.name}</span>
              <span className="item__qty">{dish.prep_time_minutes} דק׳</span>
            </button>
          ))}
        </div>
      )}
      </div>
    </Sheet>
  )
}
