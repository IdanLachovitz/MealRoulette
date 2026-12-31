import { useEffect, useState } from 'react'
import { UNITS } from '../types'
import type { Aisle, Ingredient, Unit } from '../types'
import { AISLE_OPTIONS } from '../components/aisles'
import { Icon } from '../components/Icon'
import { IngredientIcon } from '../components/IngredientIcon'
import { EditCard, Picker } from '../components/ui'
import { stepAmount } from '../engine/amountStep'
import { guessAisle } from '../engine/ingredient-art'
import { withAutoMain } from '../engine/mains'
import { unitWord } from '../engine/words'

const UNIT_OPTIONS: { value: Unit | ''; label: string }[] = [
  { value: '', label: 'בלי' },
  ...UNITS.map((u) => ({ value: u, label: u })),
]

/** "500 גרם עוף", "2 בצל", "מלח" — how an ingredient reads in a recipe. */
function describe(ing: Ingredient) {
  const unit = ing.unit && ing.quantity ? unitWord(ing.quantity, ing.unit) : (ing.unit ?? '')
  const amount = [ing.quantity ?? '', unit].join(' ').trim()
  return [amount, ing.name.trim() || 'מצרך בלי שם'].filter(Boolean).join(' ')
}

/**
 * The rows worth saving. A new row starts with no name, and one left that way
 * used to reach the shopping list as an empty line.
 */
export const namedOnly = (ingredients: Ingredient[]) => ingredients.filter((ing) => ing.name.trim())

/**
 * The amount as it's typed. It keeps its own text, since on the way to 0.5 the
 * box holds a 0, and only an amount above zero is passed on; anything else goes
 * back to the last good one when the box is left.
 */
function AmountInput({
  value,
  label,
  onCommit,
}: {
  value: number | null
  label: string
  onCommit: (quantity: number | null) => void
}) {
  const shown = value === null ? '' : String(value)
  const [text, setText] = useState(shown)
  // Changed from outside: a press of + or −, or another row moving into this place.
  useEffect(() => setText((t) => (t !== '' && Number(t) === value ? t : shown)), [value, shown])
  return (
    <input
      type="number"
      inputMode="decimal"
      min="0"
      step="any"
      placeholder="–"
      aria-label={label}
      value={text}
      onFocus={(e) => e.currentTarget.select()}
      // An amount has no sign and no exponent, and a refused "-" would leave
      // the old number in the box for the next digit to join.
      onKeyDown={(e) => {
        if (['-', '+', 'e', 'E'].includes(e.key) && !e.ctrlKey && !e.metaKey) e.preventDefault()
      }}
      onChange={(e) => {
        // Not a number yet, which reads as empty; it isn't a cleared box.
        if (e.target.validity.badInput) return
        setText(e.target.value)
        if (e.target.value === '') onCommit(null)
        else if (Number(e.target.value) > 0) onCommit(Number(e.target.value))
      }}
      onBlur={(e) => {
        // Also clears whatever the state never heard about.
        e.currentTarget.value = shown
        setText(shown)
      }}
    />
  )
}

/**
 * Ingredients are optional everywhere — a dish with none still plans and still
 * appears on the shopping list, marked as having none (FR-1.2 acceptance).
 *
 * Each ingredient used to be a card of its own with four boxes in it, each
 * under a label, so five of them filled more than a phone's screen. Now it is
 * one row: the name over its aisle, and the amount between a − and a +, over
 * its unit. Everything there can be tapped and changed; nothing is boxed.
 * Closed, which is how it always starts, the card only reads them out the way
 * a recipe does; the pencil opens them.
 */
export function IngredientsEditor({
  ingredients,
  onChange,
  amountsFor,
}: {
  ingredients: Ingredient[]
  onChange: (next: Ingredient[]) => void
  /** What the amounts are for, when it isn't obvious: a dish's are for all its days together. */
  amountsFor?: string
}) {
  // The "main" and "fixed amount" toggles aren't shown any more; the main
  // ingredient is still kept, picked automatically (engine/mains.ts), and a
  // removed main hands the mark on.
  const commit = (next: Ingredient[]) => onChange(withAutoMain(next))

  const update = (index: number, patch: Partial<Ingredient>) => {
    commit(ingredients.map((ing, i) => (i === index ? { ...ing, ...patch } : ing)))
  }

  /** The shelf follows the name, as on the shopping list, until one is picked by hand. */
  const rename = (index: number, name: string) => {
    const ing = ingredients[index]
    const guessed = ing.aisle === guessAisle(ing.name)
    update(index, guessed ? { name, aisle: guessAisle(name) } : { name })
  }

  const add = () => {
    onChange([
      ...ingredients,
      { name: '', quantity: null, unit: null, is_scalable: true, aisle: 'אחר' },
    ])
  }

  return (
    <EditCard
      title="מצרכים"
      count={namedOnly(ingredients).length}
      editLabel="עריכת המצרכים"
      summary={
        namedOnly(ingredients).length > 0 ? (
          <ul className="ing-summary">
            {namedOnly(ingredients).map((ing, i) => (
              <li key={i}>{describe(ing)}</li>
            ))}
          </ul>
        ) : (
          'אין עדיין מצרכים. לחץ על העיפרון כדי להוסיף.'
        )
      }
    >
      <p className="field__hint" style={{ marginTop: 0 }}>
        {amountsFor && ingredients.length > 0 && <strong>{amountsFor} </strong>}
        {ingredients.length === 0
          ? 'בלי מצרכים המנה עדיין נכנסת לתכנון — היא פשוט לא תוסיף כלום לרשימת הקניות.'
          : 'לחץ על שם, כמות, יחידה או מחלקה כדי לשנות. הכמות והיחידה הן רשות.'}
      </p>

      {ingredients.map((ing, i) => (
        <div key={i} className="ing">
          <IngredientIcon className="ing__icon" name={ing.name} aisle={ing.aisle} />
          <div className="ing__text">
            {/* The hidden copy of the name gives the box its height, so a long
                name wraps and shows whole; a plain input would cut it. */}
            <span className="ing__name">
              <span aria-hidden="true">{ing.name || 'שם המצרך'}</span>
              <textarea
                rows={1}
                value={ing.name}
                placeholder="שם המצרך"
                aria-label="שם המצרך"
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return
                  e.preventDefault()
                  e.currentTarget.blur()
                }}
                onChange={(e) => rename(i, e.target.value.replace(/\n/g, ' '))}
              />
            </span>
            <Picker<Aisle>
              className="ing__aisle"
              title="מחלקה בסופר"
              label={`מחלקה בסופר, ${ing.name || 'המצרך'}`}
              value={ing.aisle}
              options={AISLE_OPTIONS}
              onChange={(aisle) => update(i, { aisle })}
            />
          </div>

          <div className="ing__amount">
            <button
              type="button"
              aria-label={`יותר ${ing.name}`}
              onClick={() => update(i, { quantity: stepAmount(ing.quantity, ing.unit, 1) })}
            >
              +
            </button>
            <span>
              <AmountInput
                label={`כמות: ${ing.name || 'המצרך'}`}
                value={ing.quantity}
                onCommit={(quantity) => update(i, { quantity })}
              />
              <Picker<Unit | ''>
                className="ing__unit"
                title="יחידה"
                label={`יחידה, ${ing.name || 'המצרך'}`}
                value={ing.unit ?? ''}
                options={UNIT_OPTIONS}
                onChange={(unit) => update(i, { unit: unit || null })}
              />
            </span>
            <button
              type="button"
              aria-label={`פחות ${ing.name}`}
              disabled={ing.quantity == null}
              onClick={() => update(i, { quantity: stepAmount(ing.quantity, ing.unit, -1) })}
            >
              −
            </button>
          </div>

          <button
            type="button"
            className="ing__remove"
            aria-label={`הסרת ${ing.name || 'המצרך'}`}
            onClick={() => commit(ingredients.filter((_, x) => x !== i))}
          >
            <Icon name="close" size={18} />
          </button>
        </div>
      ))}

      <button className="btn btn--sm btn--ghost btn--block" style={{ marginTop: 10 }} onClick={add}>
        ＋ הוספת מצרך
      </button>
    </EditCard>
  )
}
