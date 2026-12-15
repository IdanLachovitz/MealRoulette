import { useState } from 'react'
import { AISLES, UNITS } from '../types'
import type { Aisle, Ingredient, Unit } from '../types'
import { Icon } from '../components/Icon'

/** A dish is built around one or two things — more than that and nothing is "main". */
const MAX_MAINS = 2

/** "500 גרם עוף", "2 בצל", "מלח" — how an ingredient reads in a recipe. */
function describe(ing: Ingredient) {
  const amount = [ing.quantity ?? '', ing.unit ?? ''].join(' ').trim()
  return [amount, ing.name.trim() || 'מצרך בלי שם'].filter(Boolean).join(' ')
}

/**
 * Ingredients are optional everywhere — a dish with none still plans and still
 * appears on the shopping list, marked as having none (FR-1.2 acceptance).
 *
 * Each ingredient used to be a bare name box, three unlabelled dropdowns and
 * two long checkbox sentences, so it wasn't clear which box was the amount
 * and which the aisle, or what "main" and "fixed" meant. Now every ingredient
 * is its own small card: the name with a remove button, then amount, unit and
 * aisle each under its own label, then the two options as toggle chips, with
 * one short line at the top explaining them. Closed, the card lists the
 * ingredients the way a recipe does, so they can be read without opening it.
 */
export function IngredientsEditor({
  ingredients,
  onChange,
}: {
  ingredients: Ingredient[]
  onChange: (next: Ingredient[]) => void
}) {
  const [open, setOpen] = useState(ingredients.length > 0)
  const mainCount = ingredients.filter((ing) => ing.is_main).length

  const update = (index: number, patch: Partial<Ingredient>) => {
    onChange(ingredients.map((ing, i) => (i === index ? { ...ing, ...patch } : ing)))
  }

  const add = () => {
    onChange([
      ...ingredients,
      { name: '', quantity: null, unit: null, is_scalable: true, aisle: 'אחר' },
    ])
    setOpen(true)
  }

  return (
    <div className="card" style={{ marginTop: 4 }}>
      <button
        className="row row--between"
        style={{ width: '100%', minHeight: 44 }}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <span className="ing-title">
          מצרכים
          {ingredients.length > 0 && <span className="ing-count">{ingredients.length}</span>}
        </span>
        <span aria-hidden="true">{open ? '▾' : '▸'}</span>
      </button>

      {!open && ingredients.length > 0 && (
        <ul className="ing-summary">
          {ingredients.map((ing, i) => (
            <li key={i}>{describe(ing)}</li>
          ))}
        </ul>
      )}

      {open && (
        <div style={{ marginTop: 8 }}>
          <p className="field__hint" style={{ marginTop: 0 }}>
            {ingredients.length === 0
              ? 'בלי מצרכים המנה עדיין נכנסת לתכנון — היא פשוט לא תוסיף כלום לרשימת הקניות.'
              : `"עיקרי" הוא מה שהמנה בנויה סביבו (עד ${MAX_MAINS}). "כמות קבועה" לא גדלה כשמבשלים ליותר סועדים, כמו מלח ושמן.`}
          </p>

          {ingredients.map((ing, i) => (
            <div key={i} className="ing">
              <div className="row" style={{ gap: 6 }}>
                <input
                  className="field__input"
                  style={{ flex: 1, fontWeight: 600 }}
                  value={ing.name}
                  placeholder="שם המצרך, למשל עגבניות"
                  aria-label="שם המצרך"
                  onChange={(e) => update(i, { name: e.target.value })}
                />
                <button
                  type="button"
                  className="btn btn--ghost btn--icon btn--sm"
                  aria-label={`הסרת ${ing.name || 'המצרך'}`}
                  onClick={() => onChange(ingredients.filter((_, x) => x !== i))}
                >
                  <Icon name="close" size={18} />
                </button>
              </div>

              <div className="ing__fields">
                <label className="ing__field">
                  <span className="label">כמות</span>
                  <input
                    className="field__input"
                    type="number"
                    inputMode="decimal"
                    placeholder="—"
                    value={ing.quantity ?? ''}
                    onChange={(e) =>
                      update(i, { quantity: e.target.value ? Number(e.target.value) : null })
                    }
                  />
                </label>
                <label className="ing__field">
                  <span className="label">יחידה</span>
                  <select
                    className="field__select"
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
                </label>
                <label className="ing__field">
                  <span className="label">מחלקה בסופר</span>
                  <select
                    className="field__select"
                    value={ing.aisle}
                    onChange={(e) => update(i, { aisle: e.target.value as Aisle })}
                  >
                    {AISLES.map((a) => (
                      <option key={a} value={a}>
                        {a}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="chip chip--sm"
                  aria-pressed={!!ing.is_main}
                  disabled={!ing.is_main && mainCount >= MAX_MAINS}
                  onClick={() => update(i, { is_main: !ing.is_main })}
                >
                  מצרך עיקרי
                </button>
                <button
                  type="button"
                  className="chip chip--sm"
                  aria-pressed={!ing.is_scalable}
                  onClick={() => update(i, { is_scalable: !ing.is_scalable })}
                >
                  כמות קבועה
                </button>
              </div>
            </div>
          ))}

          <button className="btn btn--sm btn--ghost btn--block" style={{ marginTop: 10 }} onClick={add}>
            ＋ הוספת מצרך
          </button>
        </div>
      )}
    </div>
  )
}
