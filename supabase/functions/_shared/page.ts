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
