import { useState } from 'react'
import { linkErrorText, readRecipeFromLink, type LinkedRecipe } from '../sync/ai'
import { Field } from './ui'

/** The link field on a dish's page: reads the recipe behind the link and hands it back. */
export function RecipeLink({ onRead }: { onRead: (recipe: LinkedRecipe) => void }) {
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const read = async () => {
    if (busy) return
    if (!link.trim()) return setError('צריך להדביק קישור')
    setBusy(true)
    setError(null)
    const result = await readRecipeFromLink(link)
    setBusy(false)
    if ('error' in result) setError(linkErrorText(result.error))
    else onRead(result)
  }

  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <Field label="קישור למתכון" hint="אתר מתכונים או סרטון טיקטוק. המצרכים והשלבים של המנה יוחלפו." error={error ?? undefined}>
        <input
          className="field__input"
          type="text"
          inputMode="url"
          dir="ltr"
          autoComplete="off"
          placeholder="https://"
          value={link}
          autoFocus
          onChange={(e) => {
            setLink(e.target.value)
            setError(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void read()
          }}
        />
      </Field>
      <button type="button" className="btn btn--primary btn--block" disabled={busy} onClick={() => void read()}>
        {busy ? 'קורא את המתכון…' : 'קריאת המתכון'}
      </button>
    </div>
  )
}
