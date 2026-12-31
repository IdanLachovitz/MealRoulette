// Reading a web page: its letters and its address. Pure and without Deno, so
// src/sync/functions.test.ts can test it.

function decoder(charset: string | undefined): TextDecoder | null {
  if (!charset) return null
  try {
    return new TextDecoder(charset)
  } catch {
    return null // A name nobody knows.
  }
}

/**
 * The page's text in the encoding it says it has: in the Content-Type header, or in
 * its own <meta> tag. Older Hebrew sites are in windows-1255 or iso-8859-8, and
 * read as UTF-8 they are all question marks.
 */
export function decodeHtml(bytes: Uint8Array, contentType: string | null): string {
  // A byte order mark beats anything the page says about itself.
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder().decode(bytes)
  const named = decoder(contentType?.match(/charset\s*=\s*["']?\s*([^\s"';]+)/i)?.[1])
  if (named) return named.decode(bytes)
  // The tag itself is plain ASCII, whatever the page is in.
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 4096))
  const tag = head.match(/<meta\b[^>]*?charset\s*=\s*["']?\s*([^\s"'/>;]+)/i)?.[1]
  // A page whose tag could be read that way isn't in UTF-16, whatever it says.
  const own = tag && !/^utf-?16/i.test(tag) ? decoder(tag) : null
  return (own ?? new TextDecoder()).decode(bytes)
}

const TRACKING =
  /^(utm_.*|fbclid|gclid|gclsrc|dclid|gbraid|wbraid|msclkid|yclid|ttclid|twclid|igsh|igshid|srsltid|mc_cid|mc_eid|mkt_tok|_ga|_gl|_hsenc|_hsmi)$/i

/**
 * The address to keep with a recipe: the query stays, as on many sites it is
 * what says which recipe (?p=123), without what only tracks the click. Cut out of
 * the text rather than through URLSearchParams, which would write the rest anew.
 */
export function recipeLink(url: URL): string {
  // TikTok's says who shared the video and from where; the video is in the path.
  const keep = /(^|\.)tiktok\.com$/.test(url.hostname)
    ? []
    : url.search
        .slice(1)
        .split('&')
        .filter((p) => p && !TRACKING.test(p.split('=')[0]))
  return url.origin + url.pathname + (keep.length ? `?${keep.join('&')}` : '')
}

function decodeEntities(s: string): string {
  const named: Record<string, string> = { nbsp: ' ', amp: '&', quot: '"', lt: '<', gt: '>', apos: "'", frac12: '½', frac14: '¼', frac34: '¾' }
  return s.replace(/&(#x?[0-9a-f]+|[a-z0-9]+);/gi, (all, code: string) => {
    if (code[0] !== '#') return named[code.toLowerCase()] ?? all
    const n = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10)
    return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' '
  })
}

export const stripTags = (html: string) =>
  decodeEntities(
    html
      .replace(/<(script|style|noscript|svg|head|nav|footer|form)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<(br|\/p|\/li|\/div|\/h\d|\/tr)[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim()

/** Above the page's own list, in the text the model reads. */
export const PAGE_LIST = 'המצרכים כפי שהם מוצגים בעמוד:'

const LIST_TITLE = /^ה?(מצרכים|מרכיבים|חומרים|רכיבים)(?![א-ת])|^ingredients\b/i
const METHOD_TITLE = /^(אופן ה?הכנה|אופן הכנת|דרך ה?הכנה|הוראות|הכנה\s*:?$|preparation|instructions|directions|method)/i
/** No list of ingredients is longer, and its letters come off the recipe's own room. */
const MAX_LIST = 2500

/** Far more than any page's text; keeps the search quick on a strange one. */
const MAX_LOOK = 200_000

/** Only letters and digits, each with its place in the text: sites space and punctuate the same line differently. */
function squash(text: string): { letters: string; at: number[] } {
  let letters = ''
  const at: number[] = []
  for (let i = 0; i < text.length; i++) {
    if (!/[\p{L}\p{N}]/u.test(text[i])) continue
    letters += text[i].toLowerCase()
    at.push(i)
  }
  return { letters, at }
}

/**
 * The ingredients part of a page's text, found by the embedded ingredients that
 * are in it, or null when it isn't there or adds nothing to them. At most `room`
 * letters, cut at the end of a line, so that no amount is cut in half.
 */
export function shownIngredients(page: string, embedded: string[], steps: string[], room: number): string | null {
  page = page.slice(0, MAX_LOOK)
  const { letters, at } = squash(page)
  const names = [...new Set(embedded.map((e) => squash(e).letters).filter(Boolean))]
  if (!names.length) return null

  let line = 0
  const lines = page.split('\n').map((text) => {
    const from = line
    line += text.length + 1
    return { text: text.trim(), from, to: from + text.length }
  })
  const starts = steps.map((s) => squash(s).letters.slice(0, 30)).filter((s) => s.length >= 10)
  const isStep = (text: string) => {
    const own = squash(text).letters
    return starts.some((s) => own.includes(s))
  }
  const isMethod = (l: { text: string }) => METHOD_TITLE.test(l.text) || isStep(l.text)
  // The steps name the ingredients too, close together, and they aren't the list.
  const stepLines = lines.filter((l) => isStep(l.text))

  const hits = names
    .flatMap((name, which) => {
      const found: { which: number; pos: number }[] = []
      for (let i = letters.indexOf(name); i >= 0; i = letters.indexOf(name, i + 1)) found.push({ which, pos: at[i] })
      return found
    })
    .filter(({ pos }) => !stepLines.some((l) => pos >= l.from && pos <= l.to))
    .sort((a, b) => a.pos - b.pos)
  // The list is where most of them are close together; one may also be named in
  // the story above it. The latest such place, so it starts right at the list.
  let start = -1
  let most = 0
  for (const { pos } of hits) {
    const n = new Set(hits.filter((h) => h.pos >= pos && h.pos < pos + MAX_LIST).map((h) => h.which)).size
    if (n >= most) {
      most = n
      start = pos
    }
  }
  if (start < 0 || most < names.length / 2) return null

  // Down to where the method starts, past the last embedded one: what is missing is often there.
  const first = lines.findIndex((l) => l.to >= start)
  let end = lines.findIndex((l, i) => i > first && isMethod(l))
  if (end < 0) {
    const last = hits.filter((h) => h.pos < start + MAX_LIST).at(-1)!.pos
    end = lines.findIndex((l) => l.from > last + 400)
    if (end < 0) end = lines.length
  }
  // And up to the list's title, in case the group that is missing is the first.
  let top = first
  for (let i = first; i >= 0 && start - lines[i].from < 1200 && !(i < first && isMethod(lines[i])); i--) {
    if (LIST_TITLE.test(lines[i].text) && lines[i].text.length < 40) top = i
  }
  if (top === first && first > 0) top-- // At least the name of its first group.

  const part = lines.slice(top, end).map((l) => l.text).filter(Boolean)
  const known = new Set(names)
  // The same lines and a title add nothing.
  if (!part.some((l) => !known.has(squash(l).letters) && !LIST_TITLE.test(l) && squash(l).letters)) return null
  let list = ''
  for (const l of part) {
    if (list.length + l.length + 1 > Math.min(room, MAX_LIST)) break
    list += (list ? '\n' : '') + l
  }
  return list || null
}

export interface EmbeddedRecipe {
  /** What the model reads. */
  text: string
  /** As the site wrote it. */
  recipeYield: unknown
  /** The text also has the ingredients as the page shows them (see shownIngredients). */
  withPage: boolean
}

/**
 * The schema.org Recipe a page embeds, as short text. Some sites embed only the
 * first group of ingredients, the cake without its ganache, so the list shown on
 * the page goes along whenever it has more, in what is left of `max` letters.
 */
export function embeddedRecipe(html: string, max: number): EmbeddedRecipe | null {
  // deno-lint-ignore no-explicit-any
  const find = (node: any): any => {
    if (!node || typeof node !== 'object') return null
    if (Array.isArray(node)) {
      for (const n of node) {
        const hit = find(n)
        if (hit) return hit
      }
      return null
    }
    if ([node['@type']].flat().includes('Recipe') && node.recipeIngredient) return node
    return find(node['@graph']) ?? find(node.mainEntity)
  }
  // Steps come as plain text, as HowToStep, or as sections of steps.
  // deno-lint-ignore no-explicit-any
  const steps = (v: any): string[] => {
    if (!v) return []
    if (typeof v === 'string') return [stripTags(v)]
    if (Array.isArray(v)) return v.flatMap(steps)
    if (v.itemListElement) return steps(v.itemListElement)
    return v.text || v.name ? [stripTags(String(v.text ?? v.name))] : []
  }
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const r = find(JSON.parse(m[1].trim()))
      if (!r) continue
      const lines = steps(r.recipeInstructions)
      if (!lines.length) continue
      const ingredients = [r.recipeIngredient].flat().map((i: unknown) => stripTags(String(i))).filter(Boolean)
      const text = [
        `שם: ${stripTags(String(r.name ?? ''))}`,
        `כמות: ${[r.recipeYield].flat().join(', ')}`,
        `זמן כולל: ${r.totalTime ?? ''} הכנה: ${r.prepTime ?? ''} בישול: ${r.cookTime ?? ''}`,
        `מצרכים:\n${ingredients.join('\n')}`,
        `אופן ההכנה:\n${lines.join('\n')}`,
      ].join('\n')
      const title = `\n${PAGE_LIST}\n`
      const shown = shownIngredients(stripTags(html), ingredients, lines, max - text.length - title.length)
      return { text: shown ? text + title + shown : text, recipeYield: r.recipeYield, withPage: !!shown }
    } catch {
      // Broken JSON on the page: the next block, or the text, may do.
    }
  }
  return null
}
