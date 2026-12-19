/**
 * The name a roulette combo's shared picture is stored under, for every
 * household (see quickMealPicture in src/sync/ai.ts and the `share` option of
 * supabase/functions/generate-dish-image). A combo is keyed by its label
 * ("פרגיות + פתיתים + אפונה ברוטב אדום"), not by the parts' ids: ids differ
 * in every household, while the starter library's names are the same in all
 * of them, so one picture serves everyone who rolls that plate.
 *
 * Storage paths are kept to plain ASCII, so the label is hashed. The
 * function computes the same key; keep the two in step.
 */
export function comboShareText(label: string): string {
  return label.normalize('NFC').trim().replace(/\s+/g, ' ')
}

export async function comboShareKey(label: string): Promise<string> {
  const bytes = new TextEncoder().encode(comboShareText(label))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** The public storage bucket that holds the shared combo pictures. */
export const COMBO_PHOTO_BUCKET = 'combo-photos'
