// What generate-recipe (writes a recipe) and read-recipe (reads one from a
// link) share: asking Groq for JSON, and turning its answer into a clean recipe.

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

export interface Recipe {
  servings: number
  prep_time_minutes: number | null
  ingredients: { name: string; amount: string }[]
  /** The one or two ingredients the dish is built around, as named in `ingredients`. */
  main: string[]
  steps: string[]
  tips: string[]
}

/**
 * Recipes are full of Hebrew acronyms written with a plain double quote —
 * מ"ל, ק"ג, דק"ה — which the model leaves unescaped, breaking the JSON. A
 * quote with a Hebrew letter on both sides can never be a JSON delimiter, so
 * swap it for the proper gershayim (״), which reads the same.
 */
export function fixHebrewAcronyms(text: string): string {
  return text.replace(/([א-ת])"(?=[א-ת])/g, '$1״')
}

// Never the small gpt-oss-20b the other functions use: its Hebrew recipes had
// raw chicken, doubled amounts, and tahini in place of tomato paste. Better to
// say "busy" and have the app try again.
const MODEL = 'openai/gpt-oss-120b'

/**
 * Asks for a JSON object; null when there's no usable answer. The free
 * allowance is per minute and trickles back, so when it's used up this waits
 * for it, once, if that takes no more than `maxWait` seconds.
 */
export async function askJson(
  prompt: string,
  { effort = 'medium', maxTokens = 3500, maxWait = 45 }: { effort?: 'low' | 'medium'; maxTokens?: number; maxWait?: number } = {},
): Promise<Record<string, unknown> | null> {
  const ask = (thinking = effort) =>
    fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${Deno.env.get('GROQ_API_KEY')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: 'user', content: prompt }],
        reasoning_effort: thinking,
        temperature: 0.3,
        // Reasoning counts against this too: at 2500 it sometimes used it all
        // up, and Groq then failed the whole request for invalid JSON.
        max_tokens: maxTokens,
        response_format: { type: 'json_object' },
      }),
      signal: AbortSignal.timeout(40_000),
    })
  try {
    let res = await ask()
    const wait = Number(res.headers.get('retry-after'))
    if (res.status === 429 && wait > 0 && wait <= maxWait) {
      await res.body?.cancel()
      await new Promise((done) => setTimeout(done, (wait + 0.5) * 1000))
      res = await ask()
    }
    // 400 is an answer that ran out of room before its JSON ended: once more, with less thinking.
    if (res.status === 400) {
      console.error((await res.text()).slice(0, 300))
      res = await ask('low')
    }
    if (!res.ok) {
      console.error(res.status, (await res.text()).slice(0, 300))
      return null
    }
    const content: string = (await res.json()).choices?.[0]?.message?.content ?? ''
    const match = content.match(/\{[\s\S]*\}/)
    return match ? JSON.parse(fixHebrewAcronyms(match[0])) : null
  } catch (err) {
    console.error(String(err))
    return null
  }
}

const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/[\u2010\u2011]/g, '-').trim() : '')
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

/**
 * The steps as plain lines. A recipe in parts (a sauce, a filling) sometimes
 * comes back as groups of steps, as objects, or as one text, whatever the
 * prompt asked for.
 */
function stepLines(v: unknown): string[] {
  if (typeof v === 'string') return v.split('\n')
  if (Array.isArray(v)) return v.flatMap(stepLines)
  if (!v || typeof v !== 'object') return []
  const o = v as Record<string, unknown>
  const inner = o.steps ?? o.instructions ?? o.text ?? o.description ?? (typeof o.step === 'number' ? undefined : o.step)
  return stepLines(inner ?? Object.values(o).filter((x) => typeof x === 'object' || (typeof x === 'string' && x.length > 15)))
}

/** The same for ingredients: groups are opened up into one list. */
function ingredientRows(v: unknown): { name?: unknown; amount?: unknown }[] {
  if (Array.isArray(v)) return v.flatMap(ingredientRows)
  if (typeof v === 'string') return [{ name: v }]
  if (!v || typeof v !== 'object') return []
  const o = v as Record<string, unknown>
  const inner = o.ingredients ?? o.items
  if (inner) return ingredientRows(inner)
  return 'name' in o ? [o] : Object.values(o).filter((x) => typeof x === 'object').flatMap(ingredientRows)
}

/** The model's answer as a recipe, or null when it has no ingredients or no steps. */
export function toRecipe(raw: Record<string, unknown>, servings: number): Recipe | null {
  const ingredients = ingredientRows(raw.ingredients)
    .map((i) => ({ name: text(i.name).slice(0, 80), amount: text(i.amount).slice(0, 60) }))
    .filter((i) => i.name)
    .slice(0, 40)
  // The model sometimes numbers its own steps despite being asked not to —
  // the client numbers them, so strip a leading "1." / "1)" / "שלב 1:".
  const steps = stepLines(raw.steps ?? raw.instructions)
    .map((s) => text(s).replace(/^(שלב\s*)?\d+\s*[.):]\s*/, '').slice(0, 600))
    .filter(Boolean)
    .slice(0, 25)
  if (ingredients.length === 0 || steps.length === 0) return null
  const minutes = Number(raw.prep_time_minutes)
  return {
    servings,
    prep_time_minutes: minutes > 0 ? Math.min(1440, Math.round(minutes)) : null,
    ingredients,
    main: list(raw.main).map(text).filter(Boolean).slice(0, 2),
    steps,
    tips: list(raw.tips).map((t) => text(t).slice(0, 300)).filter(Boolean).slice(0, 4),
  }
}

/** How the ingredients should come back, so the shopping list can use them. */
export const AMOUNT_RULES =
  'בשדה amount כתוב מספר בספרות ואז יחידה אחת מאלה: גרם, ק״ג, מ״ל, ליטר, כוס, כף, כפית, יחידות. ' +
  'למשל "0.5 כוס", "2 יחידות". אם אין כמות, השאר אותו ריק. ' +
  'בשדה name כתוב רק את שם המצרך, בלי הכמות. ' +
  'בשדה main כתוב את המצרך המרכזי של המנה, או שניים לכל היותר, בדיוק כמו ב-name. ' +
  'אל תשתמש בגרשיים רגילים (") בתוך הטקסט, לקיצורים כתוב ״. '
