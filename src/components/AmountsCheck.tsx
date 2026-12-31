import { useApp } from '../state'
import { doubtfulAmounts } from '../db/seed'
import { formatQuantity } from '../engine/shopping'
import { counted } from '../engine/words'
import { answerAmounts } from '../services/amounts'
import type { Dish } from '../types'
import { Notice, Sheet } from './ui'

/**
 * Asks, once per dish, whether its amounts were written for one day or for all
 * its days (services/amounts.ts). Not a popup, and no ✕: until it's answered the
 * shopping list may buy too little, but it can wait for a quiet moment.
 */
export function AmountsCheck({
  householdId,
  dishes,
  open,
  onOpenChange,
}: {
  householdId: string
  dishes: Dish[]
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { settings, toast } = useApp()
  const ids = new Set(settings.check_amounts)
  // Edited down to one day, or deleted, meanwhile: nothing left to ask.
  const waiting = dishes.filter((d) => ids.has(d.id) && !d.deleted_at && doubtfulAmounts(d).length > 0)
  if (waiting.length === 0) return null

  const answer = async (dish: Dish, wereFor: 'one day' | 'all days') => {
    const undo = await answerAmounts(dish.id, householdId, wereFor)
    if (!undo) return
    if (waiting.length === 1) onOpenChange(false)
    toast(wereFor === 'one day' ? `הכמויות של ${dish.name} עודכנו` : `הכמויות של ${dish.name} נשארו כמו שהן`, {
      label: 'בטל',
      onAction: () => void undo(),
    })
  }

  return (
    <>
      <Notice warn>
        הכמויות במנה הן עכשיו לכל הימים שלה ביחד, ולא ליום אחד. יש {counted(waiting.length, 'מנה אחת', 'מנות')} שכדאי
        לבדוק, כדי שרשימת הקניות תהיה נכונה.{' '}
        <button type="button" className="btn btn--sm btn--primary" style={{ marginTop: 6 }} onClick={() => onOpenChange(true)}>
          בדיקת הכמויות
        </button>
      </Notice>
      {open && (
        <Sheet title="הכמויות ליום אחד או לכל הימים?" onClose={() => onOpenChange(false)}>
          <p className="muted" style={{ marginTop: 0 }}>
            בחר לכל מנה אם הכמויות שכתובות בה הן ליום אחד או לכל הימים שלה.
          </p>
          <div className="stack">
            {waiting.map((dish) => (
              <div key={dish.id} className="card">
                <div className="ing-title">{dish.name}</div>
                <p className="muted" style={{ margin: '4px 0 12px' }}>
                  {doubtfulAmounts(dish)
                    .map((i) => `${i.name} ${formatQuantity(i.quantity!, i.unit ?? "יח'")}`)
                    .join(' · ')}
                </p>
                <div className="stack">
                  <button type="button" className="btn btn--ghost btn--block" onClick={() => void answer(dish, 'one day')}>
                    ליום אחד, הכפל ב־{dish.max_cover_days}
                  </button>
                  <button type="button" className="btn btn--ghost btn--block" onClick={() => void answer(dish, 'all days')}>
                    לכל {dish.max_cover_days} הימים, השאר ככה
                  </button>
                </div>
              </div>
            ))}
          </div>
        </Sheet>
      )}
    </>
  )
}
