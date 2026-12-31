/** The parts of the server functions (supabase/functions/_shared) that need no server. */
import { describe, expect, it, vi } from 'vitest'
// @ts-expect-error The app has no Node types.
import { readFileSync } from 'node:fs'
import { decodeHtml, embeddedRecipe, PAGE_LIST, recipeLink } from '../../supabase/functions/_shared/page'
import { nextTry, RETRY_MS, sendDue, STALE_MS } from '../../supabase/functions/_shared/pushQueue'
import type { DueRow, PushDeps } from '../../supabase/functions/_shared/pushQueue'
import { askedServings, pageServings, statedServings } from '../../supabase/functions/_shared/servings'
import { MAX_COVER_DAYS } from '../engine/coverage'

const source = (path: string): string => readFileSync(path, 'utf8')

describe('how many a page says its recipe is for', () => {
  it.each([
    ['4 מנות', 4],
    [['8', '8 servings'], 8],
    ['8', 8],
    [6, 6],
    ['ל-4-6 סועדים', 4],
    ['Serves 4', 4],
    ['מנות: 5', 5],
    ['24 עוגיות (6 מנות)', 6],
    ['תבנית בקוטר 26 ס"מ, 8 מנות', 8],
    [{ value: 3, unitText: 'servings' }, 3],
  ])('takes %j', (given, people) => expect(statedServings(given)).toBe(people))

  it.each([
    '', undefined, null, [], 'עוגה אחת', '1 עוגה', '24 עוגיות', 'תבנית בקוטר 26 ס"מ', 'תבנית 26',
    '6 פיצות אישיות', '1.5 ליטר', '0', [['24', '24 cookies']].flat(),
  ])('does not take %j', (given) => {
    expect(statedServings(given)).toBeNull()
    expect(pageServings(given, 6)).toBe(6)
    expect(pageServings(given, null)).toBe(4)
    expect(pageServings(given, 'לא ידוע')).toBe(4)
  })

  it("prefers the page's number to the model's", () => expect(pageServings('4 מנות', 10)).toBe(4))
})

describe('servings for a written recipe', () => {
  it('goes as high as a dish can: its most people over all its days', () => {
    const people = Number(source('src/screens/LibraryScreen.tsx').match(/value=\{draft\.base_servings\}\s+min=\{1\}\s+max=\{(\d+)\}/)![1])
    expect(askedServings(people * MAX_COVER_DAYS)).toBe(people * MAX_COVER_DAYS)
  })
  it('keeps to sensible numbers', () => {
    expect([undefined, 'x', 0, 5000].map(askedServings)).toEqual([2, 2, 1, 120])
  })
})

describe('the letters of a page', () => {
  const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0))
  /** Hebrew letters are 0xE0 to 0xFA in both of the old encodings. */
  const old = (s: string) => new Uint8Array([...s].map((c) => (c >= 'א' && c <= 'ת' ? c.charCodeAt(0) - 0x5d0 + 0xe0 : c.charCodeAt(0))))

  it('goes by the header', () => {
    expect(decodeHtml(old('<p>עוגה</p>'), 'text/html; charset=windows-1255')).toBe('<p>עוגה</p>')
    expect(decodeHtml(old('<p>עוגה</p>'), 'text/html; Charset="ISO-8859-8"')).toBe('<p>עוגה</p>')
  })
  it('goes by the tag when the header says nothing, or nonsense', () => {
    const modern = '<meta charset="windows-1255"><p>עוגה</p>'
    const older = '<META http-equiv="Content-Type" content="text/html; charset=iso-8859-8-i"><p>עוגה</p>'
    expect(decodeHtml(old(modern), 'text/html')).toBe(modern)
    expect(decodeHtml(old(older), null)).toBe(older)
    expect(decodeHtml(old(modern), 'text/html; charset=nonsense')).toBe(modern)
  })
  it('falls back to UTF-8', () => {
    const utf8 = (s: string) => new TextEncoder().encode(s)
    expect(decodeHtml(utf8('<p>עוגה</p>'), null)).toBe('<p>עוגה</p>')
    expect(decodeHtml(utf8('<meta charset="nonsense">עוגה'), 'text/html')).toContain('עוגה')
    expect(decodeHtml(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8('עוגה')]), 'text/html; charset=windows-1255')).toBe('עוגה')
    expect(decodeHtml(new Uint8Array(ascii('')), null)).toBe('')
  })
})

describe('the link kept with a recipe', () => {
  it.each([
    ['https://a.co.il/recipe.asp?id=55', 'https://a.co.il/recipe.asp?id=55'],
    ['https://a.com/?p=123&utm_source=x&fbclid=y#steps', 'https://a.com/?p=123'],
    ['https://a.com/cake?UTM_medium=x&gclid=1&igshid=2', 'https://a.com/cake'],
    // Another encoding's letters stay as they came.
    ['https://a.co.il/r?gclid=1&n=%F2%E5%E2%E4', 'https://a.co.il/r?n=%F2%E5%E2%E4'],
    ['https://www.tiktok.com/@a/video/1?is_from_webapp=1&web_id=7', 'https://www.tiktok.com/@a/video/1'],
  ])('%s', (from, to) => expect(recipeLink(new URL(from))).toBe(to))
})

describe('ingredients the embedded recipe leaves out', () => {
  const CAKE = ['2 ביצים', '1 כוס סוכר', '2 כוסות קמח']
  const li = (items: string[]) => `<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`
  const page = (embedded: string[], shown: string, steps = ['טורפים ביצים וסוכר ומוסיפים קמח.', 'ממיסים שוקולד עם שמנת ושופכים.']) =>
    `<html><head><title>עוגה</title></head><body><p>עוגה עם 1 כוס סוכר בלבד</p>
    <script type="application/ld+json">${JSON.stringify({ '@type': 'Recipe', name: 'עוגה', recipeYield: '8 מנות', recipeIngredient: embedded, recipeInstructions: steps })}</script>
    <h2>המרכיבים</h2>${shown}<h2>אופן ההכנה</h2>${li(steps)}<p>מתכונים נוספים: 7 ק"ג סוכר</p></body></html>`
  const both = `<p>לעוגה:</p>${li(CAKE)}<p>לגנאש:</p>${li(['150 גרם שוקולד מריר', '150 גרם שמנת מתוקה', '1 כוס סוכר'])}`
  const shownIn = (text: string) => text.split(PAGE_LIST + '\n')[1]

  it('come from the page, with the names of the groups', () => {
    const { text, withPage, recipeYield } = embeddedRecipe(page(CAKE, both), 7000)!
    expect(withPage).toBe(true)
    expect(recipeYield).toBe('8 מנות')
    // One in two parts is there under each; nothing from around the list is.
    expect(shownIn(text).split('\n')).toEqual([
      'המרכיבים', 'לעוגה:', ...CAKE, 'לגנאש:', '150 גרם שוקולד מריר', '150 גרם שמנת מתוקה', '1 כוס סוכר',
    ])
  })

  it('come from the page when the missing group is the first, or only the amounts are missing', () => {
    expect(shownIn(embeddedRecipe(page(['150 גרם שוקולד מריר', '150 גרם שמנת מתוקה'], both), 7000)!.text)).toContain('2 כוסות קמח')
    expect(shownIn(embeddedRecipe(page(['ביצים', 'סוכר', 'קמח'], li(CAKE)), 7000)!.text)).toContain('2 כוסות קמח')
  })

  it('are not looked for when nothing is missing, or the page shows no list', () => {
    expect(embeddedRecipe(page(CAKE, li(CAKE)), 7000)).toMatchObject({ withPage: false })
    expect(embeddedRecipe(page(CAKE, ''), 7000)).toMatchObject({ withPage: false })
  })

  it('never push the recipe itself out of the room there is, or lose half a line', () => {
    const own = embeddedRecipe(page(CAKE, ''), 7000)!.text
    for (let max = own.length; max < own.length + 200; max++) {
      const { text } = embeddedRecipe(page(CAKE, both), max)!
      expect(text.length).toBeLessThanOrEqual(max)
      expect(text.startsWith(own)).toBe(true)
      for (const line of shownIn(text)?.split('\n') ?? []) expect(both + 'המרכיבים').toContain(line)
    }
  })
})

describe('sending notifications', () => {
  const NOW = Date.parse('2026-12-31T18:00:00Z')
  const row = (extra: Partial<DueRow> = {}): DueRow => ({
    id: 'm1', endpoint: 'phone', kind: 'timer', tag: 't', title: 'אורז', body: '',
    fire_at: new Date(NOW - 10_000).toISOString(), attempts: 0, first_fire_at: null, ...extra,
  })
  /** A queue like the table: claiming takes out what is due. */
  const server = (rows: DueRow[], send: PushDeps['send'] = async () => {}) => {
    const s = { queue: rows, now: NOW, sent: 0, forgotten: [] as string[] }
    const deps: PushDeps = {
      claim: async () => {
        const due = s.queue.filter((r) => Date.parse(r.fire_at) <= s.now)
        s.queue = s.queue.filter((r) => !due.includes(r))
        return due
      },
      subscriptions: async (e) => e.map((endpoint) => ({ endpoint, p256dh: '', auth: '' })),
      send: async (sub, r) => {
        await send(sub, r)
        s.sent++
      },
      putBack: async (r) => void s.queue.push(r),
      forget: async (e) => void s.forgotten.push(e),
    }
    return { s, deps, run: () => sendDue(deps, () => s.now) }
  }
  const failing = (statusCode?: number, headers = {}) => async () => {
    throw Object.assign(new Error('no'), { statusCode, headers })
  }

  it('sends once, also when two runs overlap', async () => {
    const { s, run } = server([row()])
    await Promise.all([run(), run()])
    await run()
    expect(s.sent).toBe(1)
    expect(s.queue).toEqual([])
  })

  it.each([429, 500, 503, undefined])('puts it back after %s, and sends it the next time', async (status) => {
    const send = vi.fn().mockImplementationOnce(failing(status)).mockResolvedValue(undefined)
    const { s, run } = server([row()], send)
    expect(await run()).toMatchObject({ sent: 0, retrying: 1, dropped: 0 })
    expect(s.queue).toMatchObject([{ id: 'm1', attempts: 1, first_fire_at: row().fire_at }])
    await run()
    expect(send).toHaveBeenCalledTimes(1)
    s.now += RETRY_MS[0]
    expect(await run()).toMatchObject({ sent: 1 })
    expect(s.queue).toEqual([])
  })

  it('puts back only the one that failed', async () => {
    const { s, run } = server([row(), row({ id: 'm2', endpoint: 'other' })], async (sub) => {
      if (sub.endpoint === 'other') await failing(503)()
    })
    expect(await run()).toMatchObject({ sent: 1, retrying: 1 })
    expect(s.queue.map((r) => r.id)).toEqual(['m2'])
  })

  it('puts them back when the phones could not be read', async () => {
    const { s, deps, run } = server([row()])
    deps.subscriptions = async () => {
      throw { message: 'database is starting up' }
    }
    expect(await run()).toMatchObject({ retrying: 1, failures: ['- database is starting up'] })
    expect(s.queue).toHaveLength(1)
  })

  it('gives up after a few tries', async () => {
    const send = vi.fn(failing(500))
    const { s, run } = server([row()], send)
    for (let i = 0; i < 20; i++) {
      await run()
      s.now += 5 * 60_000
    }
    expect(send).toHaveBeenCalledTimes(RETRY_MS.length + 1)
    expect(s.queue).toEqual([])
  })

  it.each([404, 410])('forgets a phone that is gone (%s)', async (status) => {
    const { s, run } = server([row()], failing(status))
    expect(await run()).toMatchObject({ dropped: 1, retrying: 0 })
    expect(s.forgotten).toEqual(['phone'])
    expect(s.queue).toEqual([])
  })

  it('drops what the push service will never take, and what is stale by its first time', async () => {
    const refused = server([row()], failing(400))
    expect(await refused.run()).toMatchObject({ dropped: 1, retrying: 0 })
    const late = server([row({ attempts: 1, first_fire_at: new Date(NOW - STALE_MS - 1).toISOString() })])
    expect(await late.run()).toMatchObject({ sent: 0, dropped: 1 })
    expect(nextTry(row({ fire_at: new Date(NOW - STALE_MS + 1000).toISOString() }), NOW)).toBeNull()
  })

  it('waits as long as the push service asks', async () => {
    const { s, run } = server([row()], failing(429, { 'retry-after': '300' }))
    await run()
    expect(Date.parse(s.queue[0].fire_at)).toBe(NOW + 300_000)
  })
})

describe('what only the server runs', () => {
  it('never lets anyone into a household by its id, or renames it', () => {
    const body = source('supabase/schema.sql').match(/function public\.create_household[\s\S]*?end \$\$;/)![0]
    expect(body).not.toMatch(/do update/)
    expect(body).toMatch(/if not public\.is_member\(p_id\) then\s+raise exception[^;]*'MR001'/)
    expect(source('src/sync/sync.ts')).toContain("NOT_A_MEMBER = 'MR001'")
  })
  it("keeps a household's ingredients out of a shared picture", () => {
    expect(source('supabase/functions/generate-dish-image/index.ts')).toContain('const ingredients = share ? [] : sent')
  })
})
