const FINAL_LETTERS: Record<string, string> = { ך: 'כ', ם: 'מ', ן: 'נ', ף: 'פ', ץ: 'צ' }

/**
 * Words whose stem would be another product's: חלבה (halva) isn't חלב (milk).
 * And קולרבי, whose plural קולרביות keeps the י by the rule below.
 */
const KEEP_WHOLE = new Set(['חלבה', 'קולרבי'])

/**
 * A rough Hebrew stem, enough to tell that two spellings name the same
 * thing: plural endings (ים / ות), a trailing ה, the construct form's י
 * (תפוחי אדמה), a doubled yod (עגבנייה), and final letter forms all go. A
 * trailing ת stays: stripping it would make שמנת (cream) the same as שמן (oil).
 *
 * Words in יה and their plural in יות keep the י, so עגבניות, עגבניה and
 * עגבנייה all come out as עגבני: that ending makes a word of its own, and
 * without it נקניקיות (sausages) were נקניק (salami), סוכריות (candies) were
 * סוכר (sugar) and עוגיות (cookies) were עוגה (cake).
 */
export function stem(word: string): string {
  if (KEEP_WHOLE.has(word)) return word
  let w = word.replace(/[ךםןףץ]/g, (c) => FINAL_LETTERS[c]).replace(/יי/g, 'י')
  if (/..(יות|יה)$/.test(w)) return w.replace(/(ות|ה)$/, '')
  const strip = (re: RegExp) => {
    const next = w.replace(re, '')
    if (next.length >= 2) w = next
  }
  strip(/(ימ|ות)$/)
  strip(/ה$/)
  strip(/י$/)
  return w
}

/** A name's words down to their stems, without quote marks (צ'יפס, צ׳יפס) and brackets. */
export const stemWords = (name: string): string[] =>
  name
    .toLowerCase()
    .replace(/['"׳״`’]/g, '')
    .split(/[\s()]+/)
    .filter(Boolean)
    .map(stem)
