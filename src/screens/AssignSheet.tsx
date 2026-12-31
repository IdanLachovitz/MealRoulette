import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { CoverDaysChips, Sheet } from '../components/ui'
import { useToday } from '../components/useToday'
import { useApp } from '../state'
import { coverLimit } from '../engine/coverage'
import { counted } from '../engine/words'
import { addDays, dayName, dayOfMonth, formatWeekRange, weekDates } from '../engine/dates'
import { assignToDay, currentWeekStart, ensureWeekPlan, loadWeek, snapshotWeek, undoSince } from '../services/week'
import type { SessionDraft } from '../services/week'
import type { CookSession, DaySlot, WeekPlan } from '../types'

export function AssignSheet({
  householdId,
  draft,
  title,
  onClose,
  onBack,
}: {
  householdId: string
  draft: SessionDraft
  title: string
  onClose: () => void
  /** Back to the window this was opened from (see Sheet's onBack). */
  onBack?: () => void
}) {
  const { settings, toast } = useApp()
  const today = useToday()
  const [plan, setPlan] = useState<WeekPlan | null>(null)
  const [days, setDays] = useState<DaySlot[]>([])
  const [sessions, setSessions] = useState<CookSession[]>([])
  const [covers, setCovers] = useState(1)
  const [saving, setSaving] = useState(false)
  // 0 = this week, 1 = next week. Planning usually happens on Thursday or
  // Friday for the week ahead, so a spin or a fridge idea can go there too,
  // not only onto what's left of this week.
  const [weekOffset, setWeekOffset] = useState(0)
  // How far this dish stretches. A combo has no dish row, so it gets the
  // app-wide ceiling.
  const maxCoverDays =
    useLiveQuery(
      async () => (draft.dish_id ? (await db.dishes.get(draft.dish_id))?.max_cover_days : undefined),
      [draft.dish_id],
    ) ?? 4

  // What each cook of the week is called, to say whose leftovers a day has.
  const names = useLiveQuery(async () => {
    const result = new Map<string, string>()
    for (const s of sessions) {
      const dish = s.dish_id ? await db.dishes.get(s.dish_id) : undefined
      const parts = await Promise.all(
        [s.protein_id, s.carb_id, s.veg_id].map((id) => (id ? db.components.get(id) : undefined)),
      )
      result.set(s.id, dish?.name ?? parts.map((c) => c?.name).filter(Boolean).join(' + '))
    }
    return result
  }, [sessions])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const weekStart = addDays(currentWeekStart(settings), weekOffset * 7)
      const p = await ensureWeekPlan(householdId, weekStart, settings)
      const loaded = await loadWeek(p.id)
      if (cancelled) return
      setPlan(p)
      setDays(loaded.days)
      setSessions(loaded.sessions)
    })()
    return () => {
      cancelled = true
    }
  }, [householdId, settings, weekOffset])

  const assign = async (date: string) => {
    if (!plan || saving) return
    setSaving(true)
    const before = await snapshotWeek(plan.id)
    const { covers_days } = await assignToDay(householdId, plan, date, draft, settings, covers)
    const undo = await undoSince(before)
    const cut = covers_days < covers ? `, ל${counted(covers_days, 'יום אחד', 'ימים')} בלבד, כי אחר כך יש בישול אחר או שהשבוע נגמר` : ''
    toast(`שובץ ל${dayName(date)}${weekOffset ? ' בשבוע הבא' : ''}${cut}`, {
      label: 'בטל',
      onAction: () => void undo(),
    })
    onClose()
  }

  const dates = plan ? weekDates(plan.week_start_date) : []

  return (
    <Sheet title="שיבוץ ליום" onClose={onClose} onBack={onBack}>
      <p className="muted" style={{ marginTop: 0 }}>
        {title}
      </p>

      <div className="field">
        <span className="label">כמה ימים הבישול הזה מכסה?</span>
        <CoverDaysChips value={covers} max={maxCoverDays} onChange={setCovers} />
        <span className="field__hint">
          {covers === 1
            ? 'מבשלים ואוכלים באותו יום.'
            : covers === 2
              ? 'יום בישול ויום שאריות אחד.'
              : `יום בישול ו־${covers - 1} ימי שאריות.`}
        </span>
      </div>

      <div className="segmented" style={{ marginBottom: 6 }} role="group" aria-label="איזה שבוע">
        {[0, 1].map((offset) => (
          <button
            key={offset}
            type="button"
            className="segmented__btn"
            aria-pressed={weekOffset === offset}
            onClick={() => setWeekOffset(offset)}
          >
            {offset === 0 ? 'השבוע' : 'שבוע הבא'}
          </button>
        ))}
      </div>
      {plan && (
        <p className="field__hint" style={{ textAlign: 'center', margin: '0 0 10px' }}>
          {formatWeekRange(plan.week_start_date)}
        </p>
      )}

      <div className="stack">
        {dates.map((date) => {
          const day = days.find((d) => d.date === date)
          const session = sessions.find((s) => s.cook_date === date)
          const isNone = day?.role === 'none'
          const isPast = date < today
          // Can still be cooked on: the earlier cook then stops covering it.
          const leftoversOf = day?.role === 'leftovers' && day.cook_session_id ? names?.get(day.cook_session_id) : undefined
          const blocked = isNone || isPast || !!session?.is_locked
          const fits = coverLimit(date, days)
          return (
            <button
              key={date}
              className="day"
              style={blocked ? { opacity: 0.5 } : undefined}
              disabled={blocked || saving}
              onClick={() => void assign(date)}
            >
              <div className="day__date">
                <div className="day__dow">{dayName(date)}</div>
                <div className="day__num">{dayOfMonth(date)}</div>
              </div>
              <div className="day__body">
                <div className="day__title">
                  {isPast
                    ? 'היום הזה כבר עבר'
                    : isNone
                      ? 'לא מבשלים ביום הזה'
                      : session
                        ? session.is_locked
                          ? 'נעול'
                          : 'תפוס — השיבוץ יחליף'
                        : day?.role === 'leftovers'
                          ? `שאריות${leftoversOf ? ` של ${leftoversOf}` : ''}`
                          : 'פנוי'}
                </div>
                {!blocked && fits < covers && (
                  <div className="day__meta">יכסה רק {counted(fits, 'יום אחד', 'ימים')}, עד הבישול הבא או סוף השבוע</div>
                )}
              </div>
              {session?.is_locked && <span className="day__badge">🔒</span>}
            </button>
          )
        })}
      </div>
    </Sheet>
  )
}
