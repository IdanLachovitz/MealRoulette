const FINAL_LETTERS: Record<string, string> = { ך: 'כ', ם: 'מ', ן: 'נ', ף: 'פ', ץ: 'צ' }

/** Words whose stem would be another product's: חלבה (halva) isn't חלב (milk). */
const KEEP_WHOLE = new Set(['חלבה'])

/**
 * A rough Hebrew stem, enough to tell that two spellings name the same
 * thing: plural endings (ים / ות / יות), a trailing ה, the construct form's
 * י (תפוחי אדמה), a doubled yod (עגבנייה), and final letter forms all go,
 * so עגבניות, עגבניה and עגבנייה all come out as עגבנ. A trailing ת stays:
 * stripping it would make שמנת (cream) the same as שמן (oil).
 */
export function stem(word: string): string {
  if (KEEP_WHOLE.has(word)) return word
  let w = word.replace(/[ךםןףץ]/g, (c) => FINAL_LETTERS[c]).replace(/יי/g, 'י')
  const strip = (re: RegExp) => {
    const next = w.replace(re, '')
    if (next.length >= 2) w = next
  }
  strip(/(יות|ימ|ות)$/)
  strip(/ה$/)
  strip(/י$/)
  return w
}
