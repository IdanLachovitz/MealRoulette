// Supabase Edge Function (Deno) — writes a full, cookable recipe for a dish:
// quantities for every ingredient and numbered steps. A first answer is often
// wrong in ways that ruin dinner (raw chicken given 45 minutes in the oven,
// rice with "almost enough" water), so each one is checked — by plain rules,
// then by the model reading it as a chef would — and written again with the
// problems spelled out until it passes. No DB access; the key stays here.
//
// Deploy:
//   supabase functions deploy generate-recipe
//   (uses the same GROQ_API_KEY secret as generate-dish)
//
// Called from the client via:
//   const { data, error } = await client.functions.invoke('generate-recipe', {
//     body: { name, instructions, ingredients: ['עוף', 'אורז', ...], servings: 2, minutes: 40 },
//   })
import { AMOUNT_RULES, askJson, corsHeaders, json, toRecipe, type Recipe } from '../_shared/recipe.ts'
import { askedServings } from '../_shared/servings.ts'

interface RequestBody {
  name: string
  instructions?: string
  /** Empty for a dish that's only a name so far: the recipe then brings its own. */
  ingredients?: string[]
  servings?: number
  /** The prep time the dish is listed with, if any. */
  minutes?: number
}

const MAX_TRIES = 3
// The function is cut off at 150 seconds; no new try starts after this.
const LAST_START_MS = 75_000

/** What can be told without asking anyone. */
function ruleProblems(recipe: Recipe): string[] {
  const problems: string[] = []
  const all = recipe.steps.join(' ')
  if (recipe.steps.length < 3) problems.push('יש מעט מדי שלבים')
  if (!/דקות|דקה|שעה|שעות|שעתיים/.test(all)) problems.push('אין זמנים בשלבים')
  if (/[a-z]{3,}/i.test(all)) problems.push('יש מילים באנגלית בשלבים')
  if (/[\u0400-\u04FF\u0600-\u06FF\u4E00-\u9FFF]/.test(all)) problems.push('יש אותיות משפה אחרת בשלבים')
  // By the first letters, since a step says "הפטריות" or "עגבנייה" for "עגבניות".
  for (const { name } of recipe.ingredients) {
    const words = name.split(/[\s(),/־-]+/).filter((w) => w.length > 2)
    if (words.length && !words.some((w) => all.includes(w.slice(0, Math.max(3, w.length - 2)))) && !/מים|מלח|פלפל|שמן|תבלין/.test(name)) {
      problems.push(`המצרך "${name}" לא מופיע באף שלב`)
    }
  }
  return problems
}

/** The model as a strict chef. Null when it couldn't be asked, which isn't a "yes". */
async function review(name: string, recipe: Recipe): Promise<string[] | null> {
  const answer = await askJson(
    `אתה שף מנוסה שבודק מתכון לפני שהוא מתפרסם. המנה: "${name}", ל-${recipe.servings} סועדים.\n` +
      `המתכון: ${JSON.stringify({ ingredients: recipe.ingredients, steps: recipe.steps })}\n` +
      'חפש רק בעיות אמיתיות שיקלקלו את המנה או יסכנו את מי שאוכל: ' +
      'בשר, עוף, דג, ביצים או קטניות שלא יתבשלו עד הסוף; זמן או חום שגויים (למשל חזה עוף שיתייבש, או בשר לבישול ארוך שיישאר קשה); ' +
      'כמות נוזלים שגויה לאורז, לפסטה או לתבשיל; כמות לא הגיונית של מצרך; שלב חסר או סדר שלא עובד; ' +
      'מנה שונה ממה שהשם אומר; משפט בעברית שאי אפשר להבין. ' +
      'אל תציין העדפות, שיפורי טעם או ניסוח. אם המתכון עובד, החזר רשימה ריקה. ' +
      'ענה אך ורק ב-JSON: {"problems": ["מה הבעיה ואיך לתקן, במשפט אחד"]}',
    { effort: 'low', maxTokens: 2000 },
  )
  if (!answer || !Array.isArray(answer.problems)) return null
  return answer.problems.filter((p): p is string => typeof p === 'string' && p.trim() !== '').slice(0, 6)
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const body = (await req.json()) as RequestBody
    const name = (body.name ?? '').trim().slice(0, 120)
    const ingredients = (body.ingredients ?? []).map((i) => String(i).trim().slice(0, 120)).filter(Boolean).slice(0, 40)
    const servings = askedServings(body.servings)
    const minutes = Number(body.minutes) > 0 ? Math.round(Number(body.minutes)) : null
    if (!name) return json({ error: 'missing name' }, 400)
    if (!Deno.env.get('GROQ_API_KEY')) return json({ error: 'GROQ_API_KEY not configured' }, 500)

    const prompt =
      `אתה שף ישראלי מנוסה. כתוב מתכון מלא, מדויק ובדוק למנה "${name}" ל-${servings} סועדים.\n` +
      (body.instructions ? `תיאור קצר של המנה: ${body.instructions.trim().slice(0, 600)}\n` : '') +
      (ingredients.length
        ? `המצרכים של המנה: ${ingredients.join(', ')}.\n` +
          'השתמש בכל המצרכים האלה ובכמויות שלהם, ומותר להוסיף רק בסיסים שיש בכל מטבח ' +
          '(מלח, פלפל, שמן, מים, שום, תבלינים נפוצים), לא חלבון נוסף ולא מצרך מרכזי חדש. '
        : 'בחר את המצרכים המקובלים למנה הזו, כאלה שמוצאים בסופר בישראל. ') +
      (minutes ? `הזמן המתוכנן הוא בערך ${minutes} דקות. אם המנה דורשת יותר זמן כדי לצאת טוב, כתוב את הזמן האמיתי. ` : '') +
      AMOUNT_RULES +
      'כתוב את השלבים בעברית פשוטה ותקינה, בלשון רבים סתמית (חותכים, מוסיפים, מבשלים). ' +
      'כל שלב הוא פעולה אחת או שתיים, עם זמן, חום אש או טמפרטורת תנור, ואיך יודעים שזה מוכן. ' +
      'לאורז, לפסטה ולקטניות כתוב כמות מים מדויקת. בשר, עוף ודג חייבים להתבשל עד הסוף בלי להתייבש. בין 4 ל-10 שלבים. ' +
      'ענה אך ורק ב-JSON תקין בפורמט הזה, בלי טקסט נוסף: ' +
      '{"prep_time_minutes": 40, ' +
      '"ingredients": [{"name": "שם המצרך", "amount": "500 גרם"}], ' +
      '"main": ["המצרך המרכזי"], ' +
      '"steps": ["שלב 1 בלי המספר", "שלב 2"], ' +
      '"tips": ["טיפ קצר אחד או שניים, לא חובה"]}'

    const started = Date.now()
    let problems: string[] = []
    let previous: Recipe | null = null
    for (let tries = 1; tries <= MAX_TRIES && Date.now() - started < LAST_START_MS; tries++) {
      const raw = await askJson(
        previous
          ? `${prompt}\nבניסיון הקודם כתבת: ${JSON.stringify({ ingredients: previous.ingredients, steps: previous.steps })}\n` +
              `נמצאו בו הבעיות האלה: ${problems.join('; ')}.\nכתוב את המתכון מחדש כשכולן מתוקנות.`
          : prompt,
      )
      const recipe = raw && toRecipe(raw, servings)
      if (!recipe) continue
      problems = ruleProblems(recipe)
      if (problems.length === 0) {
        const found = await review(name, recipe)
        // Couldn't be checked: say so rather than pass off an unchecked recipe.
        if (found === null) return json({ error: 'busy' }, 503)
        problems = found
      }
      if (problems.length === 0) return json({ ...recipe, tries })
      console.log(name, 'try', tries, problems)
      previous = recipe
    }
    return json({ error: previous ? 'no good recipe' : 'busy', problems }, previous ? 502 : 503)
  } catch (err) {
    return json({ error: String(err) }, 500)
  }
})
