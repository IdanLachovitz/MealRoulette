import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { alive, newId, now, remove, save } from '../db/repo'
import { useApp } from '../state'
import { useToday } from '../components/useToday'
import { EmptyState, Field, Picker, Sheet } from '../components/ui'
import { AISLE_OPTIONS } from '../components/aisles'
import { IngredientIcon } from '../components/IngredientIcon'
import { guessAisle } from '../engine/ingredient-art'
import { formatQuantity } from '../engine/shopping'
import { splitByFridge } from '../engine/fridge'
import { byTick, settle, SETTLE_MS, waiting } from '../engine/tickOrder'
import type { Settled } from '../engine/tickOrder'
import { addDays, formatWeekRange } from '../engine/dates'
import { HeaderSubtitle } from '../components/shell'
import { currentWeekStart, ensureWeekPlan, regenerateShoppingList, toggleBought } from '../services/week'
import { AISLES } from '../types'
import type { Aisle, ShoppingItem, Unit, WeekPlan } from '../types'

/** Step size and starting amount for each unit — grams move in 50s, a
 * kilo/cup in halves, everything else one at a time. */
const UNIT_STEP: Record<Unit, number> = {
  'גרם': 50,
  'ק"ג': 0.5,
  'מ"ל': 50,
  'ליטר': 0.5,
  "יח'": 1,
  כוס: 0.5,
  כף: 1,
  כפית: 1,
}

export function ShoppingScreen({ householdId }: { householdId: string }) {
  const { settings, toast } = useApp()
  /** The week asked for. What's shown is `plan`, below. */
  const [opened, setOpened] = useState<WeekPlan | null>(null)
  const [adding, setAdding] = useState(false)
  // 0 = this week, 1 = next week. The shopping for a week is usually done just
  // before it starts, and its list was already being built, only never shown.
  const [weekOffset, setWeekOffset] = useState(0)
  useToday() // re-renders at midnight, so a new week brings its own list
  const weekStart = addDays(currentWeekStart(settings), weekOffset * 7)

  useEffect(() => {
    let cancelled = false
    void ensureWeekPlan(householdId, weekStart, settings).then((p) => {
      if (!cancelled) setOpened(p)
    })
    return () => {
      cancelled = true
    }
  }, [householdId, weekStart, settings])

  // The list together with the week it's for: when the week changes, the screen
  // stays whole on the old one until the new list is read, rather than showing
  // one week's lines under the other's dates. No default, here and for the
  // fridge: undefined while loading, so "הרשימה ריקה" never flashes.
  const list = useLiveQuery(
    async () =>
      opened
        ? { plan: opened, items: alive(await db.shoppingItems.where('week_plan_id').equals(opened.id).toArray()) }
        : undefined,
    [opened?.id],
  )
  const plan = list?.plan
  const items = list?.items

  // The fridge is per-device and never syncs, while the list is shared, so
  // nothing is written back: each phone just sorts the list against its own
  // fridge. Rows the fridge covers sit in their own group at the bottom
  // instead of disappearing, in case there's not quite enough at home.
  const fridgeItems = useLiveQuery(
    () => db.fridgeItems.where('household_id').equals(householdId).toArray(),
    [householdId],
  )
  const { toBuy, atHome } = useMemo(
    () => splitByFridge(items ?? [], (fridgeItems ?? []).map((f) => f.name)),
    [items, fridgeItems],
  )

  // Ticked lines move to the end of their aisle a moment after the last tick,
  // not under the finger (engine/tickOrder.ts).
  const [settled, setSettled] = useState<Settled>(() => new Map())
  const moving = waiting(items ?? [], settled)
  const latest = useRef<ShoppingItem[]>([])
  latest.current = items ?? []
  useEffect(() => {
    if (!moving) setSettled(settle(items ?? []))
  }, [moving, items])
  // Apart from the one above, so another write to the list doesn't start the wait over.
  useEffect(() => {
    if (!moving) return
    const t = window.setTimeout(() => setSettled(settle(latest.current)), SETTLE_MS)
    return () => window.clearTimeout(t)
  }, [moving])

  const grouped = useMemo(() => {
    const map = new Map<Aisle, ShoppingItem[]>()
    for (const aisle of AISLES) map.set(aisle, [])
    for (const item of toBuy) {
      map.get(item.aisle)?.push(item)
    }
    return [...map.entries()]
      .filter(([, list]) => list.length > 0)
      .map(([aisle, list]) => [aisle, byTick(list, settled)] as const)
  }, [toBuy, settled])

  // "נקנו" counts only what actually has to be bought.
  const total = toBuy.length
  const done = toBuy.filter((i) => i.is_checked).length

  /** FR-7.8 — plain text, so it pastes straight into WhatsApp. */
  const shareText = () => {
    const lines: string[] = ['רשימת קניות']
    for (const [aisle, list] of grouped) {
      lines.push('', `— ${aisle} —`)
      for (const item of list) {
        lines.push(`${item.is_checked ? '✓' : '•'} ${item.name}${item.quantity_text ? ` — ${item.quantity_text}` : ''}`)
      }
    }
    if (atHome.length > 0) {
      lines.push('', '— יש במקרר —')
      for (const item of atHome) lines.push('✓ ' + item.name)
    }
    return lines.join('\n')
  }

  const share = async () => {
    const text = shareText()
    if (navigator.share) {
      try {
        await navigator.share({ title: 'רשימת קניות', text })
        return
      } catch (e) {
        // Closing the share sheet is a "no", not a request to copy instead.
        if (e instanceof Error && e.name === 'AbortError') return
      }
    }
    try {
      await navigator.clipboard.writeText(text)
      toast('הרשימה הועתקה')
    } catch {
      toast('לא הצלחתי לשתף או להעתיק את הרשימה')
    }
  }

  if (!plan || !items || !fridgeItems) return <div className="muted">טוען…</div>

  return (
    <div>
      <HeaderSubtitle>{formatWeekRange(plan.week_start_date)}</HeaderSubtitle>
      <div className="segmented" style={{ marginBottom: 12 }} role="group" aria-label="איזה שבוע">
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
      <div className="row row--between" style={{ marginBottom: 10 }}>
        <span className="label">
          {done}/{total} נקנו
        </span>
        <div className="row" style={{ gap: 6 }}>
          <button
            className="btn btn--sm btn--ghost"
            onClick={async () => {
              await regenerateShoppingList(householdId, plan, settings.default_diners)
              toast('הרשימה חושבה מחדש')
            }}
          >
            ↻ רענון
          </button>
          <button className="btn btn--sm btn--ghost" onClick={() => void share()} disabled={items.length === 0}>
            שיתוף
          </button>
          <button className="btn btn--sm btn--primary" onClick={() => setAdding(true)}>
            ＋
          </button>
        </div>
      </div>

      {items.length === 0 ? (
        <EmptyState
          icon="🛒"
          title="הרשימה ריקה"
          body="הרשימה נבנית מהבישולים של אותו שבוע. אחרי שתתכנן שבוע — ותוסיף מצרכים למנות — היא תתמלא לבד."
          action={
            <button className="btn btn--ghost" onClick={() => setAdding(true)}>
              הוספה ידנית
            </button>
          }
        />
      ) : (
        <div className="aisles">
        {grouped.map(([aisle, list]) => (
          <AisleGroup key={aisle} aisle={aisle} list={list} />
        ))}
        </div>
      )}

      {atHome.length > 0 && (
        <div className="aisle" style={{ opacity: 0.75 }}>
          <div className="aisle__head">
            <span>יש לך במקרר 🧊</span>
            <span>{atHome.length}</span>
          </div>
          <p className="field__hint" style={{ margin: '0 0 6px' }}>
            לפי מה שרשום אצלך במקרר. אם אין מספיק, סמן וקנה בכל זאת.
          </p>
          {atHome.map((item) => (
            <ItemRow key={item.id} item={item} />
          ))}
        </div>
      )}

      {adding && (
        <ManualItemSheet
          householdId={householdId}
          planId={plan.id}
          onClose={() => setAdding(false)}
        />
      )}
    </div>
  )
}

const SLIDE_MS = 280

/** One aisle's lines. When their order changes, each slides from where it was to its new place. */
function AisleGroup({ aisle, list }: { aisle: Aisle; list: ShoppingItem[] }) {
  const ref = useRef<HTMLDivElement>(null)
  const last = useRef<{ ids: string[]; tops: Map<string, number> } | null>(null)
  useLayoutEffect(() => {
    const group = ref.current
    if (!group) return
    const rows = [...group.querySelectorAll<HTMLElement>('.item')]
    const ids = list.map((i) => i.id)
    // offsetTop, which a slide still running doesn't affect, and from the aisle's
    // own top, as the page above it may have moved too.
    const tops = new Map(rows.map((row, i) => [ids[i], row.offsetTop - group.offsetTop]))
    const before = last.current
    last.current = { ids, tops }
    // Only for lines that changed places: one added or deleted isn't a move.
    if (!before || before.ids.join() === ids.join() || before.ids.length !== ids.length) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    rows.forEach((row, i) => {
      const from = before.tops.get(ids[i])
      if (from === undefined) return
      // Caught mid-slide, it goes on from where it is on the screen.
      const at = from + new DOMMatrixReadOnly(getComputedStyle(row).transform).m42 - tops.get(ids[i])!
      row.getAnimations().forEach((a) => a instanceof CSSTransition || a.cancel())
      if (Math.abs(at) < 1) return
      row.animate([{ transform: `translateY(${at}px)` }, { transform: 'none' }], {
        duration: SLIDE_MS,
        easing: 'cubic-bezier(0.2, 0, 0, 1)', // --ease-em
      })
    })
  })
  return (
    <div ref={ref} className="aisle">
      <div className="aisle__head">
        <span>{aisle}</span>
        <span>{list.filter((i) => i.is_checked).length}/{list.length}</span>
      </div>
      {list.map((item) => (
        <ItemRow key={item.id} item={item} />
      ))}
    </div>
  )
}

function ItemRow({ item }: { item: ShoppingItem }) {
  const { toast } = useApp()
  const onDelete = async () => {
    await remove('shopping_items', item)
    toast(`"${item.name}" נמחק`, { label: 'בטל', onAction: () => void save('shopping_items', item) })
  }
  return (
    <div className={`item${item.is_checked ? ' item--checked' : ''}`}>
      <button
        className="row"
        style={{ flex: 1, gap: 10, minHeight: 32 }}
        aria-pressed={item.is_checked}
        onClick={() => void toggleBought(item.id)}
      >
        <span className="item__box" aria-hidden="true">
          {item.is_checked ? '✓' : ''}
        </span>
        <IngredientIcon className="item__icon" name={item.name} aisle={item.aisle} />
        <span className="item__name">{item.name}</span>
        {item.quantity_text && <span className="item__qty">{item.quantity_text}</span>}
      </button>
      {item.source === 'manual' && (
        <button
          className="btn btn--danger btn--icon btn--sm"
          aria-label={`מחיקת ${item.name}`}
          onClick={() => void onDelete()}
        >
          ✕
        </button>
      )}
    </div>
  )
}

function ManualItemSheet({
  householdId,
  planId,
  onClose,
}: {
  householdId: string
  planId: string
  onClose: () => void
}) {
  const [name, setName] = useState('')
  const [qty, setQty] = useState(1)
  const [unit, setUnit] = useState<Unit>("יח'")
  const [aisle, setAisle] = useState<Aisle>('אחר')
  const [aisleTouched, setAisleTouched] = useState(false)

  // Re-guess the shelf as the name changes, but only until the shopper picks
  // one manually — after that their choice sticks even if they keep typing.
  useEffect(() => {
    if (!aisleTouched) setAisle(guessAisle(name))
  }, [name, aisleTouched])

  const step = UNIT_STEP[unit]

  // A double click is two adds before the sheet has had time to close.
  const added = useRef(false)
  const add = async () => {
    const trimmed = name.trim()
    if (!trimmed || added.current) return
    added.current = true
    // Manual rows survive every regeneration of the automatic part (FR-7.6).
    await save('shopping_items', {
      id: newId(),
      household_id: householdId,
      updated_at: now(),
      deleted_at: null,
      week_plan_id: planId,
      name: trimmed,
      quantity_text: formatQuantity(qty, unit),
      aisle,
      source: 'manual',
      is_checked: false,
      match_key: `manual:${newId()}`,
    })
    onClose()
  }

  return (
    <Sheet title="הוספה לרשימה" onClose={onClose}>
      <Field label="מה צריך">
        <input
          className="field__input"
          value={name}
          autoFocus
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void add()
          }}
          placeholder="נייר סופג"
        />
      </Field>
      <Field group label="כמות">
        <div className="qty-stepper">
          <button
            type="button"
            className="qty-stepper__btn qty-stepper__btn--plus"
            aria-label="הוספת כמות"
            onClick={() => setQty((q) => Math.round((q + step) * 100) / 100)}
          >
            +
          </button>
          <div className="qty-stepper__mid">
            <div className="qty-stepper__num">{qty}</div>
            <Picker<Unit>
              className="qty-stepper__unit"
              title="יחידה"
              value={unit}
              options={(Object.keys(UNIT_STEP) as Unit[]).map((u) => ({ value: u, label: u }))}
              onChange={(nextUnit) => {
                setUnit(nextUnit)
                setQty(UNIT_STEP[nextUnit])
              }}
            />
          </div>
          <button
            type="button"
            className="qty-stepper__btn"
            aria-label="הפחתת כמות"
            disabled={qty <= step}
            onClick={() => setQty((q) => Math.max(step, Math.round((q - step) * 100) / 100))}
          >
            −
          </button>
        </div>
      </Field>
      <Field group label="מדף">
        <Picker<Aisle>
          className="field__select"
          title="מדף"
          chevron
          value={aisle}
          options={AISLE_OPTIONS}
          onChange={(next) => {
            setAisle(next)
            setAisleTouched(true)
          }}
        />
      </Field>
      <button className="btn btn--primary btn--block" onClick={() => void add()}>
        הוספה
      </button>
    </Sheet>
  )
}
