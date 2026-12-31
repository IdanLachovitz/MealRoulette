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
// 2. Cloudflare Workers AI, CF_ACCOUNT_ID + CF_API_TOKEN: FLUX.2 [klein]
//    first (far more photographic), FLUX.1 [schnell] if that fails. Both
//    cost about 100 "neurons" a picture, so the free 10,000 a day are
//    around a hundred pictures, with no per-minute limit. (Lucid Origin and
//    FLUX.2 [dev] look as good but cost 25-30 times as much: a few pictures
//    a day.) CF_IMAGE_MODEL overrides the first choice.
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
// CF_ACCOUNT_ID, CF_API_TOKEN, CF_IMAGE_MODEL, DEAPI_API_KEY, NVIDIA_API_KEY.

import { decodeBase64, encodeBase64 } from 'https://deno.land/std@0.224.0/encoding/base64.ts'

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
  /**
   * false: Cloudflare's picture or none, never Pollinations' (slower, one per
   * 45 s, and a clearly weaker picture). A dish's own photo asks this way,
   * so it gets the good picture or a reason ("quota": Cloudflare's free
   * daily allowance is used up), not a worse one in its place.
   */
  fallback?: boolean
  /**
   * The roulette's plate: store the new picture as the combo's shared one,
   * which every household then loads instead of making its own (see
   * quickMealPicture in src/sync/ai.ts). Never overwrites one already there.
   * `ingredients` are then ignored.
   */
  share?: boolean
}

/**
 * Why each service that was tried didn't give a picture, sent back with the
 * answer, so a failing service shows up in the app's network log instead of
 * only in the server's.
 */
let errors: string[] = []
/** How long each step took, in ms, returned with the answer to see what's slow. */
let timings: Record<string, number> = {}
const since = (t: number) => Math.round(performance.now() - t)

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify({ ...body, ...(errors.length ? { errors } : {}), timings }), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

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

/**
 * How the picture is shot, in English, for every service: a real
 * photograph of home cooking (the models drift toward glossy, airbrushed
 * "food ad" renders otherwise), framed close for the roulette's plate.
 */
const framing = (square: boolean) =>
  'Real, unretouched photograph taken with a full-frame camera and a 50mm lens, soft natural window light, ' +
  'true-to-life colors and textures, home cooking rather than a restaurant or advertising shot; not an illustration, not CGI. ' +
  'One single continuous photo of one served meal, never a collage, grid or split panels. ' +
  (square
    ? 'Shot from directly above: the whole meal heaped together in one generous pile in the centre of the frame, ' +
      'on a plain, flat, evenly lit, solid bright blue background with clear space all round it; no plate, bowl, pan, cutlery or table.'
    : 'Served on a plain plate, shot at a 45 degree angle, shallow depth of field.')

/**
 * The look, in a few words, put right after the sentence that names the
 * food. NVIDIA's copy of FLUX.2 reads only the first ~77 tokens of a prompt
 * (about 55 words; tested: with the look at the end it drew a close-up with
 * no blue background, and with a long look first it left out the second and
 * third foods). So that prompt is: the foods' names, this, then the details.
 * The roulette's plate gives Cloudflare the very same prompt, so the two
 * services draw the same picture. "No plate" in the prompt made NVIDIA draw
 * a plate now and then; the food "lying straight on" the surface doesn't.
 */
const PLATE_LOOK =
  'Real home-cooking photo from directly above: all of it heaped together in one pile lying straight on a flat, solid bright blue surface.'
const DISH_LOOK = 'Real home-cooked food photo on a plain white plate on a wooden table, soft window light, 45 degree angle.'

/** The description's first sentence (the foods' names), the look, then the rest. */
function lookFirst(desc: string, look: string): string {
  const end = desc.search(/[.!?](\s|$)/)
  if (end < 0 || end > 220) return `${look} ${desc}`
  return `${desc.slice(0, end + 1)} ${look} ${desc.slice(end + 1).trim()}`.trim()
}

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
  const fallback = square ? `Food photograph of ${name}. ${PLATE_LOOK}` : `Realistic food photograph of ${name}. ${framing(square)}`
  const groqApiKey = Deno.env.get('GROQ_API_KEY')
  if (!groqApiKey) return fallback
  const parts = partsOf(name)
  const ingredientLine = ingredients.length ? ` המרכיבים: ${ingredients.slice(0, 10).join(', ')}.` : ''
  const partsLine =
    parts.length > 1
      ? `זו ארוחה שמורכבת בדיוק מ־${parts.length} החלקים האלה: ${parts.join(' | ')}. כל אחד מהם חייב להופיע בתיאור, כמנה נפרדת, ` +
        'ואסור להוסיף שום מאכל, תוספת, רוטב או קישוט שלא ברשימה. ' +
        // NVIDIA's backup reads only the start of the description, so the
        // first sentence names every part.
        'התחל את התיאור במשפט קצר שמונה את כל החלקים באנגלית (למשל "Chicken schnitzel, white rice and a chopped vegetable salad."), ורק אחריו תאר כל חלק.'
      : 'תאר רק את המנה הזו, בלי להוסיף תוספות, רטבים או קישוטים שאינם חלק ממנה. ' +
        'התחל את התיאור במשפט קצר שהוא רק שם המנה באנגלית (למשל "Chicken schnitzel."), ורק אחריו תאר אותה.'
  const request =
    `שם המנה: "${name}".${ingredientLine}\n${partsLine}\n` +
    'תרגם כל חלק במדויק לאוכל שהוא באמת (למשל פרגיות = boneless grilled chicken thighs, פתיתים = Israeli pearl couscous), ' +
    'וכתוב באנגלית משפט אחד או שניים למחולל תמונות, עד 45 מילים בסך הכל: איך כל חלק נראה (צבע, צורה, מרקם), כתמונת אוכל ריאליסטית. ' +
    'הכל מבושל עד הסוף, כמו בבית: עוף, הודו ובשר טחון אף פעם לא ורודים מבפנים, ואל תתאר חתך בבשר. ' +
    'תאר רק את האוכל עצמו: בלי צלחת, קערה, שולחן או רקע (את אלה מוסיפים בנפרד). ' +
    'זו תמונה אחת: כל החלקים מונחים יחד, זה לצד זה, כארוחה אחת מוגשת, לא קולאז\' ולא תמונות נפרדות. ' +
    'ענה אך ורק ב-JSON תקין: {"prompt": "..."}'
  // Without the English description the picture model only gets a Hebrew
  // name it can't read, so it draws a random dish. Each Groq model has its
  // own daily request limit (about 100 a day each on the free plan, used
  // up by a batch of photos), so on a refusal or a bad reply the next model
  // writes it instead.
  for (const model of ['openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'qwen/qwen3-32b']) {
    try {
      const res = await fetchWithTimeout('https://api.groq.com/openai/v1/chat/completions', 15_000, {
        method: 'POST',
        headers: { Authorization: `Bearer ${groqApiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: request }],
          ...(model.startsWith('openai/') ? { reasoning_effort: 'low' } : {}),
          temperature: 0.2,
          max_tokens: 800,
        }),
      })
      if (!res.ok) {
        errors.push(`groq ${model} ${res.status}: ${(await res.text()).slice(0, 200)}`)
        continue
      }
      const content = (await res.json()).choices?.[0]?.message?.content as string | undefined
      const match = content?.match(/\{[\s\S]*\}/)
      // A name with a quote in it (תפו"א) can make the reply slightly
      // malformed JSON; that must not throw.
      const prompt = match ? (JSON.parse(match[0]).prompt as string | undefined) : undefined
      if (prompt?.trim()) {
        return square ? `${lookFirst(prompt.trim(), PLATE_LOOK)} No text.` : `${prompt.trim()} No text. ${framing(square)}`
      }
      errors.push(`groq ${model}: no prompt in ${String(content).slice(0, 200)}`)
    } catch (err) {
      errors.push(`groq ${model}: ${String(err)}`)
    }
  }
  return fallback
}

/** Same name, same picture, where the service takes a seed (Pollinations caps it at 2^31-1). */
function seedFor(name: string) {
  let seed = 0
  for (let i = 0; i < name.length; i++) seed = ((seed * 31 + name.charCodeAt(i)) >>> 0) & 0x7fffffff
  return seed
}

/** One Cloudflare model; FLUX.2 takes a multipart form, the older models JSON. */
async function runCloudflare(model: string, prompt: string, square: boolean): Promise<string | null> {
  const account = Deno.env.get('CF_ACCOUNT_ID')
  const token = Deno.env.get('CF_API_TOKEN')
  if (!account || !token) return null
  // Sized to what the app keeps (dish photos are shrunk to 900 px, the plate's
  // to 640): FLUX.2 is priced per 512x512 tile, so these smaller pictures
  // stretch the free daily allowance to about twice as many.
  const [width, height] = square ? [576, 576] : [800, 600]
  let body: BodyInit
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` }
  if (model.includes('flux-2')) {
    const form = new FormData()
    form.append('prompt', prompt)
    form.append('width', String(width))
    form.append('height', String(height))
    body = form
  } else {
    headers['Content-Type'] = 'application/json'
    // flux-1-schnell takes no seed (it rejects the field) and up to 8 steps.
    body = JSON.stringify({ prompt, steps: 8 })
  }
  try {
    const res = await fetchWithTimeout(
      `https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${model}`,
      40_000,
      { method: 'POST', headers, body },
    )
    if (!res.ok) {
      errors.push(`cloudflare ${model} ${res.status}: ${(await res.text()).slice(0, 300)}`)
      return null
    }
    // The Stable Diffusion models answer with the PNG itself, FLUX with JSON.
    const type = res.headers.get('content-type') || ''
    if (type.startsWith('image/')) {
      return `data:${type};base64,${encodeBase64(new Uint8Array(await res.arrayBuffer()))}`
    }
    const data = await res.json()
    const image = (data?.result?.image ?? data?.image) as string | undefined
    if (!image) errors.push(`cloudflare ${model}: no image in ${JSON.stringify(data).slice(0, 200)}`)
    return image ? `data:image/jpeg;base64,${image}` : null
  } catch (err) {
    errors.push(`cloudflare ${model}: ${String(err)}`)
    return null
  }
}

/** Which Cloudflare model made the last picture, sent back with it. */
let cloudflareModel = ''

async function viaCloudflare(prompt: string, square: boolean): Promise<string | null> {
  const first = Deno.env.get('CF_IMAGE_MODEL') || '@cf/black-forest-labs/flux-2-klein-4b'
  for (const model of [first, '@cf/black-forest-labs/flux-1-schnell']) {
    const image = await runCloudflare(model, prompt, square)
    if (image) {
      cloudflareModel = model
      return image
    }
  }
  return null
}

/**
 * The backup for when Cloudflare's free daily allowance is used up: NVIDIA's
 * hosted copy of the same FLUX.2 klein 4B, so the picture looks the same.
 * Free (a "trial" service with no published daily cap; users report about
 * 40 requests a minute). Needs the NVIDIA_API_KEY secret; skipped without it.
 * Its preview API makes only 1024x1024 and takes no seed: the app shows
 * dish photos cropped to fit (object-fit: cover), so square is fine.
 */
/**
 * What NVIDIA gets (see PLATE_LOOK on why the order matters). The plate's
 * prompt is already in that order; a dish photo's has the full look at the
 * end, past where NVIDIA reads, so it gets the short one after the name.
 */
function shortPrompt(prompt: string, square: boolean): string {
  if (square) return prompt.slice(0, 800)
  const style = framing(square)
  const desc = prompt.endsWith(style) ? prompt.slice(0, -style.length).replace(/No text\.\s*$/, '').trim() : prompt
  return lookFirst(desc, DISH_LOOK).slice(0, 800)
}

async function viaNvidia(prompt: string, square: boolean): Promise<string | null> {
  const key = Deno.env.get('NVIDIA_API_KEY')
  if (!key) return null
  // One patient try: the free service is shared, and at busy times a
  // picture waits in its queue for 30-90 s. A second request on top only
  // queues behind the first, so it isn't sent; a filtered picture (its
  // filter now and then blocks an ordinary dish) is tried once more.
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetchWithTimeout(
        'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux.2-klein-4b',
        110_000,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: shortPrompt(prompt, square), width: 1024, height: 1024, steps: 4 }),
        },
      )
      if (!res.ok) {
        errors.push(`nvidia ${res.status}: ${(await res.text()).slice(0, 300)}`)
        return null
      }
      const art = (await res.json())?.artifacts?.[0]
      if (art?.finishReason === 'SUCCESS' && typeof art?.base64 === 'string') {
        return `data:image/jpeg;base64,${art.base64}`
      }
      errors.push(`nvidia: ${art?.finishReason ?? 'no image'}`)
      if (art?.finishReason !== 'CONTENT_FILTERED') return null
    } catch (err) {
      errors.push(`nvidia: ${String(err)}`)
      return null
    }
  }
  return null
}

/**
 * deAPI (deapi.ai): another host of the same FLUX.2 klein 4B, tried after
 * Cloudflare and before NVIDIA, because it answers in seconds where
 * NVIDIA's shared free queue can take minutes. Its free (Basic) plan is
 * 3 pictures a minute and 100 a day, from a $5 sign-up credit (about
 * $0.002 a picture at these sizes); past that, NVIDIA is still there.
 * Needs the DEAPI_API_KEY secret; skipped without it. The call is a job:
 * it returns a request id, and the picture is ready at /jobs/{id} a few
 * seconds later, as a URL that is fetched and returned as a data URL.
 */
async function viaDeapi(prompt: string, square: boolean): Promise<string | null> {
  const key = Deno.env.get('DEAPI_API_KEY')
  if (!key) return null
  const headers = { Authorization: `Bearer ${key}`, Accept: 'application/json', 'Content-Type': 'application/json' }
  // Sizes in steps of 128 (its models' resolution step); dish photos are
  // shown cropped to fit, so 3:2 for 4:3 is fine.
  const [width, height] = square ? [512, 512] : [768, 512]
  try {
    const start = await fetchWithTimeout('https://api.deapi.ai/api/v2/images/generations', 15_000, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: 'Flux_2_Klein_4B_BF16',
        prompt: prompt.slice(0, 2000),
        width,
        height,
        steps: 4,
        seed: Math.floor(Math.random() * 2_147_483_647),
      }),
    })
    if (!start.ok) {
      errors.push(`deapi ${start.status}: ${(await start.text()).slice(0, 300)}`)
      return null
    }
    const id = (await start.json())?.data?.request_id as string | undefined
    if (!id) {
      errors.push('deapi: no request id')
      return null
    }
    const deadline = Date.now() + 60_000
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 1_000))
      const res = await fetchWithTimeout(`https://api.deapi.ai/api/v2/jobs/${id}`, 10_000, { headers })
      if (!res.ok) {
        // The status endpoint is rate limited separately (50 a minute); a
        // refusal there is worth another look, not giving up.
        if (res.status === 429) continue
        errors.push(`deapi job ${res.status}: ${(await res.text()).slice(0, 200)}`)
        return null
      }
      const job = (await res.json())?.data
      if (job?.status === 'error') {
        errors.push(`deapi job error: ${job.error_code ?? ''} ${job.error_reason ?? ''}`)
        return null
      }
      if (job?.status === 'done' && typeof job.result_url === 'string') {
        const img = await fetchWithTimeout(job.result_url, 20_000)
        if (!img.ok) {
          errors.push(`deapi image ${img.status}`)
          return null
        }
        const type = img.headers.get('content-type')?.split(';')[0] || 'image/png'
        return `data:${type};base64,${encodeBase64(new Uint8Array(await img.arrayBuffer()))}`
      }
    }
    errors.push('deapi: no picture within 60 s')
  } catch (err) {
    errors.push(`deapi: ${String(err)}`)
  }
  return null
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

/**
 * The storage name of a combo's shared picture: the SHA-256 of its label.
 * Must match comboShareKey in src/engine/comboKey.ts.
 */
async function comboShareKey(label: string): Promise<string> {
  const text = label.normalize('NFC').trim().replace(/\s+/g, ' ')
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Stores a new plate picture in the public combo-photos bucket. The service
 * role writes it (the bucket has no insert policy, so phones can only read),
 * and x-upsert is off, so a picture already there is kept. A failure here
 * only means the next household makes its own; the answer goes out anyway.
 */
async function storeShared(name: string, dataUrl: string): Promise<void> {
  try {
    const [head, b64] = dataUrl.split(',', 2)
    const type = head.match(/^data:([^;]+)/)?.[1] ?? 'image/jpeg'
    const key = await comboShareKey(name)
    const res = await fetchWithTimeout(
      `${Deno.env.get('SUPABASE_URL')}/storage/v1/object/combo-photos/${key}`,
      15_000,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`,
          'Content-Type': type,
          'Cache-Control': 'max-age=31536000',
          'x-upsert': 'false',
        },
        body: decodeBase64(b64),
      },
    )
    // 409/400 "already exists": another household stored it first; fine.
    if (!res.ok && res.status !== 409) errors.push(`share ${res.status}: ${(await res.text()).slice(0, 200)}`)
  } catch (err) {
    errors.push(`share: ${String(err)}`)
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  errors = []
  timings = {}
  try {
    const { name, ingredients: sent = [], prompt_only = false, square = false, fallback = true, share = false } = (await req.json()) as RequestBody
    if (!name?.trim()) return json({ error: 'name is required' }, 400)
    // A shared picture is every household's, stored by the food's name alone, so
    // one household's own ingredients have no say in it.
    const ingredients = share ? [] : sent
    let t = performance.now()
    const prompt = await englishPrompt(name, ingredients, square)
    timings.groq = since(t)
    const hasCloudflare = !!(Deno.env.get('CF_ACCOUNT_ID') && Deno.env.get('CF_API_TOKEN'))
    if (prompt_only && !hasCloudflare) return json({ prompt })

    t = performance.now()
    const flux = await viaCloudflare(prompt, square)
    timings.cloudflare = since(t)
    // Only the roulette's plates (square) are shared, and only FLUX pictures.
    const keep = async (url: string) => {
      if (share && square) await storeShared(name, url)
    }
    if (flux) {
      await keep(flux)
      return json({ image_data_url: flux, provider: `cloudflare ${cloudflareModel}`, prompt })
    }
    // Cloudflare's daily allowance used up (or down): the same model at
    // deAPI, then at NVIDIA.
    t = performance.now()
    const deapi = await viaDeapi(prompt, square)
    timings.deapi = since(t)
    if (deapi) {
      await keep(deapi)
      return json({ image_data_url: deapi, provider: 'deapi flux.2-klein-4b', prompt })
    }
    t = performance.now()
    const nvidia = await viaNvidia(prompt, square)
    timings.nvidia = since(t)
    if (nvidia) {
      await keep(nvidia)
      return json({ image_data_url: nvidia, provider: 'nvidia flux.2-klein-4b', prompt })
    }
    // The roulette renders Pollinations from the phone instead (faster).
    if (prompt_only) return json({ prompt })
    if (!fallback && hasCloudflare) {
      // 4006: "you have used up your daily free allocation", until midnight UTC.
      const quota = errors.some((e) => e.includes('4006') || e.includes('daily free allocation'))
      return json({ error: quota ? 'quota' : 'failed', errors })
    }

    const pollinations = await viaPollinations(prompt, name, square)
    if (pollinations) return json({ image_data_url: pollinations, provider: 'pollinations', prompt })
    return json({ error: 'no picture service answered' }, 502)
  } catch (err) {
    return json({ error: String(err) }, 500)
  }
})
