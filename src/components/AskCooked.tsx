import { useCallback, useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getMeta, setMeta } from '../db/db'
import { ASK_DAYS_BACK, askKey, cooksToAskAbout } from '../engine/askCooked'
import { addDays, dayName, dayOfMonth } from '../engine/dates'
import { markCooked } from '../services/week'
import { useApp, useSyncStatus } from '../state'
import type { CookSession } from '../types'
import type { CookPicture } from './comboPlate'
import { DishPicture } from './DishArt'
import { Modal } from './ui'
import { useToday } from './useToday'

/** Cooks this phone said weren't made (askKey), so it doesn't ask again. Not synced. */
const SAID_NO_KEY = 'cooked_said_no'

/** The day the message was closed without an answer. Kept only until the app is closed, or the next day. */
let putOff: string | null = null

/**
 * Asks about each dish whose day has passed without it being marked: was it
 * made? A dish the other phone answers about meanwhile leaves the list.
 */
export function AskCooked({
  householdId,
  hold,
  nameOf,
  pictureOf,
}: {
  householdId: string
  /** Something else is open on the screen, so not now. */
  hold: boolean
  /** Empty for a dish that's no longer in the library. */
  nameOf: (s: CookSession) => string
  pictureOf: (s: CookSession) => CookPicture | null
}) {
  const { toast } = useApp()
  const { state } = useSyncStatus()
  const today = useToday()
  const [open, setOpen] = useState(false)
  const pending = useLiveQuery(
    async () =>
      cooksToAskAbout(
        (await db.cookSessions.where('cook_date').between(addDays(today, -ASK_DAYS_BACK), today).toArray()).filter(
          (s) => s.household_id === householdId,
        ),
        await getMeta<string[]>(SAID_NO_KEY, []),
        today,
      ),
    [householdId, today],
  )
  const asked = (pending ?? []).filter((s) => nameOf(s))
  const any = asked.length > 0

  // Not the moment the app opens: the other phone's answer may be in the sync
  // that's just starting. Once open it stays, though every answer starts a sync.
  useEffect(() => {
    if (open || !any || hold || state === 'syncing' || putOff === today) return
    const timer = window.setTimeout(() => setOpen(true), 1200)
    return () => window.clearTimeout(timer)
  }, [open, any, hold, state, today])

  // All answered: the next day's question waits its turn like the first.
  useEffect(() => {
    if (open && pending && !any) setOpen(false)
  }, [open, pending, any])

  const later = useCallback(() => {
    putOff = today
    setOpen(false)
  }, [today])

  const answer = async (s: CookSession, made: boolean) => {
    const name = nameOf(s)
    // From the stored row, which may have changed since the message opened.
    const mark = async (cooked: boolean) => {
      const current = await db.cookSessions.get(s.id)
      if (current && !current.deleted_at && current.is_cooked !== cooked) await markCooked(householdId, current, cooked)
    }
    const setNo = (no: boolean) =>
      db.transaction('rw', db.meta, async () => {
        const rest = (await getMeta<string[]>(SAID_NO_KEY, [])).filter((k) => k !== askKey(s))
        // The latest are enough: older ones are too far back to be asked about.
        await setMeta(SAID_NO_KEY, no ? [...rest, askKey(s)].slice(-50) : rest)
      })
    await (made ? mark(true) : setNo(true))
    toast(made ? `"${name}" סומן כבושל` : `"${name}" לא סומן כבושל`, {
      label: 'בטל',
      onAction: () => void (made ? mark(false) : setNo(false)),
    })
  }

  if (!open || !any) return null
  const title = asked.length === 1 ? 'המנה הזו בושלה?' : 'המנות האלה בושלו?'
  return (
    <Modal title={title} onClose={later}>
      <h2 className="ask-cooked__title">{title}</h2>
      <p className="field__hint">כך האפליקציה יודעת לא להציע שוב מנה שאכלת לא מזמן.</p>
      {asked.map((s) => (
        <div key={askKey(s)} className="ask-cooked__dish">
          <DishPicture className="ask-cooked__img" name={nameOf(s)} {...pictureOf(s)} />
          <div className="ask-cooked__text">
            <span className="field__hint">
              {s.cook_date === addDays(today, -1) ? `אתמול, ${dayName(s.cook_date)}` : `${dayName(s.cook_date)} ${dayOfMonth(s.cook_date)}`}
            </span>
            <span className="ask-cooked__name">{nameOf(s)}</span>
          </div>
          <div className="ask-cooked__answers">
            <button type="button" className="btn btn--primary" aria-label={`כן, ${nameOf(s)} בושל`} onClick={() => void answer(s, true)}>
              כן
            </button>
            <button type="button" className="btn btn--ghost" aria-label={`לא, ${nameOf(s)} לא בושל`} onClick={() => void answer(s, false)}>
              לא
            </button>
          </div>
        </div>
      ))}
    </Modal>
  )
}
