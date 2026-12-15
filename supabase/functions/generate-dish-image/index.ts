// Supabase Edge Function (Deno) — a picture of a dish: for a library dish
// with no photo yet, and for a meal put together on the roulette.
//
// Three picture services, best first; each is used only when its secrets
// are set, and a failure falls through to the next:
//
// 1. Google Gemini image ("Nano Banana"), GEMINI_API_KEY: by far the most
//    faithful to the actual food, and it reads the Hebrew dish name as is.
//    Paid per picture (no free tier on the API). GEMINI_IMAGE_MODEL picks
//    the model, gemini-2.5-flash-image by default.
// 2. Cloudflare Workers AI (FLUX.1 schnell), CF_ACCOUNT_ID + CF_API_TOKEN:
//    free up to a daily allowance (a few hundred pictures), fast, and no
//    per-minute limit. CF_IMAGE_MODEL picks the model.
// 3. Pollinations.ai's free address, always there: one picture every 45
//    seconds per network, shared with other apps on this server's network.
//
// FLUX and Pollinations need an English prompt, which Groq writes from the
// Hebrew name, told to describe exactly the dish's parts and nothing else
// (it used to invent sides and sauces).
//
// The picture comes back as a data URL, the same shape as an uploaded photo.
// `prompt_only` (from the roulette) asks for just the English prompt when
// only Pollinations is available, so the phone can load the picture from
// its own network (see quickMealPicture in src/sync/ai.ts); when a better
// service is set up, the picture is made here anyway, since that's faster.
//
// Deploy: supabase functions deploy generate-dish-image
// Secrets: GROQ_API_KEY; optional GEMINI_API_KEY, GEMINI_IMAGE_MODEL,
// CF_ACCOUNT_ID, CF_API_TOKEN, CF_IMAGE_MODEL.

import { encodeBase64 } from 'https://deno.land/std@0.224.0/encoding/base64.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

interface RequestBody {
  name: string
  ingredients?: string[]
  /** Just the English prompt, unless a picture service better than Pollinations is set up. */
  prompt_only?: boolean
  /** Square and close up, for the roulette's round plate; otherwise 4:3 on a plate. */
  square?: boolean
}

/**
 * Why each service that was tried didn't give a picture, sent back with the
 * answer, so a failing service shows up in the app's network log instead of
 * only in the server's.
 */
let errors: string[] = []

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(errors.length ? { ...body, errors } : body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

async function fetchWithTimeout(url: string, ms: number, init?: RequestInit): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

/** "קבב + פתיתים + סלט" — a meal from the roulette is its parts joined by "+". */
const partsOf = (name: string) =>
  name
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean)

/** How the picture is framed, in English, for every service. */
const framing = (square: boolean) =>
  square
    ? 'Shot from directly above, close up: the food fills the whole square frame edge to edge, no plate rim, bowl edge or table visible.'
    : 'Served on a plain plate, shot at a 45 degree angle, soft natural daylight, shallow depth of field.'

/** Gemini reads Hebrew, so it gets the names as they are, with a strict brief. */
function geminiPrompt(name: string, ingredients: string[], square: boolean) {
  const parts = partsOf(name)
  const what =
    parts.length > 1
      ? `a home-cooked meal made of exactly these ${parts.length} foods, each clearly visible as its own portion: ${parts.map((p) => `"${p}"`).join(', ')} (Hebrew names; Israeli home cooking).`
      : `the home-cooked dish "${name}" (Hebrew name; Israeli home cooking).`
  const extra = ingredients.length ? ` Its ingredients include: ${ingredients.slice(0, 10).join(', ')}.` : ''
  return (
    `A realistic, appetizing food photograph of ${what}${extra} ` +
    'Show only these foods, cooked the way they are usually made; do not add other dishes, sides, sauces or garnishes. ' +
    `No text, no logos, no people. ${framing(square)}`
  )
}

async function viaGemini(name: string, ingredients: string[], square: boolean): Promise<string | null> {
  const key = Deno.env.get('GEMINI_API_KEY')
  if (!key) return null
  const model = Deno.env.get('GEMINI_IMAGE_MODEL') || 'gemini-2.5-flash-image'
  try {
    const res = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      40_000,
      {
        method: 'POST',
        headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: geminiPrompt(name, ingredients, square) }] }],
          generationConfig: {
            responseModalities: ['IMAGE'],
            imageConfig: { aspectRatio: square ? '1:1' : '4:3' },
          },
        }),
      },
    )
    if (!res.ok) {
      errors.push(`gemini ${res.status}: ${(await res.text()).slice(0, 300)}`)
      return null
    }
    const data = await res.json()
    const parts = data?.candidates?.[0]?.content?.parts ?? []
    const image = parts.find((p: { inlineData?: { data?: string } }) => p.inlineData?.data)?.inlineData
    return image ? `data:${image.mimeType || 'image/png'};base64,${image.data}` : null
  } catch (err) {
    errors.push(`gemini: ${String(err)}`)
    return null
  }
}

/** Groq writes the English prompt FLUX and Pollinations need. */
async function englishPrompt(name: string, ingredients: string[], square: boolean): Promise<string> {
  const fallback = `Realistic food photograph of ${name}. ${framing(square)}`
  const groqApiKey = Deno.env.get('GROQ_API_KEY')
  if (!groqApiKey) return fallback
  const parts = partsOf(name)
  const ingredientLine = ingredients.length ? ` המרכיבים: ${ingredients.slice(0, 10).join(', ')}.` : ''
  const partsLine =
    parts.length > 1
      ? `זו ארוחה שמורכבת בדיוק מ־${parts.length} החלקים האלה: ${parts.join(' | ')}. כל אחד מהם חייב להופיע בתיאור, כמנה נפרדת, ` +
        'ואסור להוסיף שום מאכל, תוספת, רוטב או קישוט שלא ברשימה.'
      : 'תאר רק את המנה הזו, בלי להוסיף תוספות, רטבים או קישוטים שאינם חלק ממנה.'
  const request =
    `שם המנה: "${name}".${ingredientLine}\n${partsLine}\n` +
    'תרגם כל חלק במדויק לאוכל שהוא באמת (למשל פרגיות = boneless grilled chicken thighs, פתיתים = Israeli pearl couscous), ' +
    'וכתוב באנגלית משפט אחד או שניים למחולל תמונות: איך כל חלק נראה (צבע, צורה, מרקם), כתמונת אוכל ריאליסטית. ' +
    'ענה אך ורק ב-JSON תקין: {"prompt": "..."}'
  try {
    const res = await fetchWithTimeout('https://api.groq.com/openai/v1/chat/completions', 10_000, {
      method: 'POST',
      headers: { Authorization: `Bearer ${groqApiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'openai/gpt-oss-20b',
        messages: [{ role: 'user', content: request }],
        reasoning_effort: 'low',
        temperature: 0.3,
        max_tokens: 400,
      }),
    })
    if (!res.ok) return fallback
    const content = (await res.json()).choices?.[0]?.message?.content as string | undefined
    const match = content?.match(/\{[\s\S]*\}/)
    // A name with a quote in it (תפו"א) can make the reply slightly
    // malformed JSON; that must not throw.
    const prompt = match ? (JSON.parse(match[0]).prompt as string | undefined) : undefined
    return prompt?.trim() ? `${prompt.trim()} No text. ${framing(square)}` : fallback
  } catch {
    return fallback
  }
}

/** Same name, same picture, where the service takes a seed (Pollinations caps it at 2^31-1). */
function seedFor(name: string) {
  let seed = 0
  for (let i = 0; i < name.length; i++) seed = ((seed * 31 + name.charCodeAt(i)) >>> 0) & 0x7fffffff
  return seed
}

async function viaCloudflare(prompt: string): Promise<string | null> {
  const account = Deno.env.get('CF_ACCOUNT_ID')
  const token = Deno.env.get('CF_API_TOKEN')
  if (!account || !token) return null
  const model = Deno.env.get('CF_IMAGE_MODEL') || '@cf/black-forest-labs/flux-1-schnell'
  try {
    const res = await fetchWithTimeout(
      `https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${model}`,
      30_000,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        // flux-1-schnell takes no seed (it rejects the field); steps 1–8.
        body: JSON.stringify({ prompt, steps: 6 }),
      },
    )
    if (!res.ok) {
      errors.push(`cloudflare ${res.status}: ${(await res.text()).slice(0, 300)}`)
      return null
    }
    const data = await res.json()
    const image = data?.result?.image as string | undefined
    if (!image) errors.push(`cloudflare: no image in ${JSON.stringify(data).slice(0, 200)}`)
    return image ? `data:image/jpeg;base64,${image}` : null
  } catch (err) {
    errors.push(`cloudflare: ${String(err)}`)
    return null
  }
}

async function viaPollinations(prompt: string, name: string, square: boolean): Promise<string | null> {
  const [w, h] = square ? [512, 512] : [800, 600]
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=${w}&height=${h}&seed=${seedFor(name)}&nologo=true`
  try {
    const res = await fetchWithTimeout(url, 30_000)
    const type = res.headers.get('content-type') || ''
    if (!res.ok || !type.startsWith('image/')) {
      errors.push(`pollinations ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`)
      return null
    }
    return `data:${type};base64,${encodeBase64(new Uint8Array(await res.arrayBuffer()))}`
  } catch (err) {
    errors.push(`pollinations: ${String(err)}`)
    return null
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  errors = []
  try {
    const { name, ingredients = [], prompt_only = false, square = false } = (await req.json()) as RequestBody
    if (!name?.trim()) return json({ error: 'name is required' }, 400)

    const gemini = await viaGemini(name, ingredients, square)
    if (gemini) return json({ image_data_url: gemini, provider: 'gemini' })

    const prompt = await englishPrompt(name, ingredients, square)
    const hasCloudflare = !!(Deno.env.get('CF_ACCOUNT_ID') && Deno.env.get('CF_API_TOKEN'))
    if (prompt_only && !hasCloudflare) return json({ prompt })

    const flux = await viaCloudflare(prompt)
    if (flux) return json({ image_data_url: flux, provider: 'cloudflare', prompt })
    // The roulette renders Pollinations from the phone instead (faster).
    if (prompt_only) return json({ prompt })

    const pollinations = await viaPollinations(prompt, name, square)
    if (pollinations) return json({ image_data_url: pollinations, provider: 'pollinations', prompt })
    return json({ error: 'no picture service answered' }, 502)
  } catch (err) {
    return json({ error: String(err) }, 500)
  }
})
