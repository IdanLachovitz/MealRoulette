import { AISLES, UNITS } from '../types'
import type { Aisle, Ingredient, Unit } from '../types'
import { Icon } from '../components/Icon'
import { IngredientIcon } from '../components/IngredientIcon'
import { EditCard } from '../components/ui'
import { stepAmount } from '../engine/amountStep'
import { withAutoMain } from '../engine/mains'

/** "500 גרם עוף", "2 בצל", "מלח" — how an ingredient reads in a recipe. */
function describe(ing: Ingredient) {
  const amount = [ing.quantity ?? '', ing.unit ?? ''].join(' ').trim()
  return [amount, ing.name.trim() || 'מצרך בלי שם'].filter(Boolean).join(' ')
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
}: {
  ingredients: Ingredient[]
  onChange: (next: Ingredient[]) => void
}) {
  // The "main" and "fixed amount" toggles aren't shown any more; the main
  // ingredient is still kept, picked automatically (engine/mains.ts), and a
  // removed main hands the mark on.
  const commit = (next: Ingredient[]) => onChange(withAutoMain(next))

  const update = (index: number, patch: Partial<Ingredient>) => {
    commit(ingredients.map((ing, i) => (i === index ? { ...ing, ...patch } : ing)))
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
      count={ingredients.length}
      editLabel="עריכת המצרכים"
      summary={
        ingredients.length > 0 ? (
          <ul className="ing-summary">
            {ingredients.map((ing, i) => (
              <li key={i}>{describe(ing)}</li>
            ))}
          </ul>
        ) : (
          'אין עדיין מצרכים. לחץ על העיפרון כדי להוסיף.'
        )
      }
    >
      <p className="field__hint" style={{ marginTop: 0 }}>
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
                onChange={(e) => update(i, { name: e.target.value.replace(/\n/g, ' ') })}
              />
            </span>
            <select
              className="ing__aisle"
              aria-label={`מחלקה בסופר: ${ing.name || 'המצרך'}`}
              value={ing.aisle}
              onChange={(e) => update(i, { aisle: e.target.value as Aisle })}
            >
              {AISLES.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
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
              <input
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                placeholder="–"
                aria-label={`כמות: ${ing.name || 'המצרך'}`}
                value={ing.quantity ?? ''}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => update(i, { quantity: e.target.value ? Number(e.target.value) : null })}
              />
              <select
                aria-label={`יחידה: ${ing.name || 'המצרך'}`}
                value={ing.unit ?? ''}
                onChange={(e) => update(i, { unit: (e.target.value || null) as Unit | null })}
              >
                <option value="">בלי</option>
                {UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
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
