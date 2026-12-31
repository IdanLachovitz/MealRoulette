import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getMeta, setMeta } from '../db/db'
import { alive, save } from '../db/repo'
import { importSeedLibrary, SEED_COUNTS } from '../db/seed'
import { notifyHouseholdChanged, useApp, useSyncStatus } from '../state'
import { EmptyState, Field, Notice, NumberInput, Switch } from '../components/ui'
import { getSupabase, isSyncConfigured } from '../sync/supabase'
import { runSync } from '../sync/sync'
import { currentUserEmail, joinHousehold, signOut } from '../sync/household'
import { dishImageErrorText, generateDishImageWithAi } from '../sync/ai'
import {
  disablePush,
  enablePush,
  getPushPrefs,
  isPushEnabled,
  pushSupport,
  setPushPrefs,
} from '../sync/push'
import type { PushPrefs } from '../sync/push'
import { REMINDER_HOUR } from '../engine/reminders'
import { licenseLabel, realPhotoOf, withMyPhoto } from '../db/photos'
import { fetchRealPhoto } from '../services/dishPhotos'
import { exportLibrary, importBackup } from '../services/backup'
import { applyDinersChange } from '../services/week'
import { daysBetween, toISODate } from '../engine/dates'
import { addedText, counted } from '../engine/words'
import type { Dish, Household } from '../types'
import { COMPONENT_LABEL } from '../types'

export function SettingsScreen({ householdId }: { householdId: string }) {
  const { household, settings, updateSettings, theme, setTheme, toast } = useApp()
  const [section, setSection] = useState<'settings' | 'history'>('settings')

  if (!household) return null

  return (
    <div>
      <div className="segmented" style={{ marginBottom: 14 }}>
        <button
          className="segmented__btn"
          aria-pressed={section === 'settings'}
          onClick={() => setSection('settings')}
        >
          הגדרות
        </button>
        <button
          className="segmented__btn"
          aria-pressed={section === 'history'}
          onClick={() => setSection('history')}
        >
          היסטוריה
        </button>
      </div>

      {section === 'history' ? (
        <HistorySection householdId={householdId} />
      ) : (
        <div className="settings-cols">
          <SyncSection household={household} />

          {/* Light / dark: only here now, right under sync (the header's
              quick toggle is gone). */}
          <div className="card">
            <span className="label">מראה</span>
            <div className="chips" style={{ marginTop: 8 }}>
              {(
                [
                  ['system', 'לפי המכשיר'],
                  ['light', 'בהיר'],
                  ['dark', 'כהה'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  className="chip"
                  aria-pressed={theme === value}
                  onClick={() => setTheme(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="card">
            <Field label="כמה אנשים אוכלים" hint="בסיס חישוב הכמויות ברשימת הקניות. לארוחה עם אורחים אפשר לשנות גם בבישול עצמו.">
              <NumberInput
                lazy
                min={1}
                max={30}
                value={settings.default_diners}
                onCommit={(n) =>
                  void (async () => {
                    await updateSettings({ default_diners: n })
                    await applyDinersChange(householdId, settings.default_diners, n)
                  })()
                }
              />
            </Field>

            <Field group label="ברירת מחדל: כמה בישולים בשבוע">
              <div className="chips">
                {[2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    className="chip"
                    aria-pressed={settings.default_cook_days_count === n}
                    onClick={() => void updateSettings({ default_cook_days_count: n })}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </Field>

            <Field label="צינון מנה (ימים)" hint="מנה שבושלה לא תוגרל שוב בתוך התקופה הזו.">
              <NumberInput
                lazy
                min={0}
                max={365}
                value={settings.dish_cooldown_days}
                onCommit={(n) => void updateSettings({ dish_cooldown_days: n })}
              />
            </Field>

            <Field label="צינון רכיב (ימים)">
              <NumberInput
                lazy
                min={0}
                max={365}
                value={settings.component_cooldown_days}
                onCommit={(n) => void updateSettings({ component_cooldown_days: n })}
              />
            </Field>
          </div>

          <NotificationsSection />

          <PhotoSourceSection householdId={householdId} onToast={toast} />

          <DishImagesSection householdId={householdId} onToast={toast} />

          <BackupSection householdId={householdId} onToast={toast} />
        </div>
      )}
    </div>
  )
}

/**
 * Push notifications for this phone (sync/push.ts): the evening reminder on a
 * cooking day, and cooking-mode timers that go off with the screen locked.
 * Per device, like the fridge — turning them on here doesn't touch the
 * partner's phone.
 */
function NotificationsSection() {
  const support = pushSupport()
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [prefs, setPrefs] = useState<PushPrefs | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void isPushEnabled().then(setEnabled)
    void getPushPrefs().then(setPrefs)
  }, [])

  const update = (patch: Partial<PushPrefs>) => {
    if (!prefs) return
    const next = { ...prefs, ...patch }
    setPrefs(next)
    void setPushPrefs(next)
  }

  if (support === 'unsupported') return null

  return (
    <div className="card">
      <span className="label">התראות</span>

      {support === 'needs-install' ? (
        <p className="field__hint" style={{ marginTop: 8, lineHeight: 1.6 }}>
          באייפון, התראות עובדות רק כשהאפליקציה מותקנת במסך הבית: בספארי, שיתוף ← "הוספה
          למסך הבית", ואז לפתוח אותה משם.
        </p>
      ) : enabled === null || prefs === null ? null : !enabled ? (
        <>
          <p className="field__hint" style={{ marginTop: 8, lineHeight: 1.6 }}>
            תזכורת ב־{REMINDER_HOUR}:00 ביום שמבשלים בו, וטיימרים במצב בישול שמצלצלים גם כשהמסך כבוי.
          </p>
          <button
            className="btn btn--primary btn--block"
            style={{ marginTop: 10 }}
            disabled={busy}
            onClick={() =>
              void (async () => {
                setBusy(true)
                setError(null)
                const failure = await enablePush()
                setBusy(false)
                if (failure) setError(failure)
                else setEnabled(true)
              })()
            }
          >
            {busy ? 'מפעיל…' : 'הפעל התראות 🔔'}
          </button>
        </>
      ) : (
        <>
          <div className="row row--between" style={{ marginTop: 10 }}>
            <div>
              <div style={{ fontSize: 16.5 }}>תזכורת ביום בישול</div>
              <div className="field__hint">ב־{REMINDER_HOUR}:00, עם המנה וזמן ההכנה.</div>
            </div>
            <Switch checked={prefs.daily} onChange={(v) => update({ daily: v })} label="תזכורת ביום בישול" />
          </div>
          <div className="row row--between" style={{ marginTop: 10 }}>
            <div>
              <div style={{ fontSize: 16.5 }}>טיימרים במצב בישול</div>
              <div className="field__hint">מצלצלים גם כשהטלפון נעול.</div>
            </div>
            <Switch checked={prefs.timers} onChange={(v) => update({ timers: v })} label="טיימרים במצב בישול" />
          </div>
          <button
            className="btn btn--sm btn--ghost"
            style={{ marginTop: 12 }}
            disabled={busy}
            onClick={() =>
              void (async () => {
                setBusy(true)
                await disablePush()
                setBusy(false)
                setEnabled(false)
              })()
            }
          >
            כבה התראות במכשיר הזה
          </button>
        </>
      )}

      {error && <p className="field__error">{error}</p>}
    </div>
  )
}

/**
 * AI photos or real ones. The real photos' credits (CC BY / BY-SA licenses
 * require one) are listed here, folded away under "קרדיטים לתמונות". They
 * used to sit under each photo on its dish's page, where they read as
 * clutter on every dish.
 */
function PhotoSourceSection({ householdId, onToast }: { householdId: string; onToast: (msg: string) => void }) {
  const { settings, updateSettings } = useApp()
  const [finding, setFinding] = useState<{ done: number; total: number } | null>(null)
  const dishes = useLiveQuery(
    async () => alive(await db.dishes.where('household_id').equals(householdId).toArray()),
    [householdId],
    [] as Dish[],
  )
  const withoutReal = (dishes ?? []).filter((d) => !realPhotoOf(d))

  /** Dishes added before real photos existed — one search at a time. */
  const findMissing = async () => {
    if (!isSyncConfigured) {
      onToast('הסנכרון כבוי, אז אין גישה לחיפוש תמונות. הגדר אותו קודם.')
      return
    }
    const targets = withoutReal
    let found = 0
    setFinding({ done: 0, total: targets.length })
    for (const dish of targets) {
      const photo = await fetchRealPhoto(dish)
      if (photo) {
        const current = await db.dishes.get(dish.id)
        if (current && !current.real_photo) {
          await save('dishes', { ...current, real_photo: photo })
          found++
        }
      }
      setFinding((f) => (f ? { ...f, done: f.done + 1 } : f))
    }
    setFinding(null)
    onToast(
      targets.length === 1
        ? found
          ? 'נמצאה תמונה אמיתית למנה.'
          : 'לא נמצאה תמונה אמיתית למנה.'
        : `נמצאו תמונות אמיתיות ל־${found} מתוך ${targets.length} מנות.`,
    )
  }

  return (
    <div className="card">
      <span className="label">איזה תמונות להציג</span>
      <div className="chips" style={{ marginTop: 8 }}>
        {(
          [
            ['ai', 'תמונות AI'],
            ['real', 'תמונות אמיתיות'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            className="chip"
            aria-pressed={settings.photo_source === value}
            onClick={() => void updateSettings({ photo_source: value })}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="field__hint" style={{ marginTop: 6, lineHeight: 1.6 }}>
        למנות מאגר ההתחלה נבחרה ידנית תמונה אמיתית ברישיון חופשי, ולכל מנה חדשה מחפשים
        אחת אוטומטית ברשת. מנה בלי תמונה אמיתית, או עם תמונה שהעלית בעצמך, ממשיכה להציג את התמונה שלה.
      </p>
      {withoutReal.length > 0 && (
        <button
          className="btn btn--ghost btn--block"
          style={{ marginTop: 6 }}
          disabled={!!finding}
          onClick={() => void findMissing()}
        >
          {finding
            ? `מחפש תמונות… ${finding.done}/${finding.total}`
            : withoutReal.length === 1
              ? 'חיפוש תמונה אמיתית למנה אחת 🔎'
              : `חיפוש תמונות אמיתיות ל־${withoutReal.length} מנות 🔎`}
        </button>
      )}
      <PhotoCredits dishes={dishes ?? []} />
    </div>
  )
}

/** Who took each real photo in the library and under which license, behind a fold. */
function PhotoCredits({ dishes }: { dishes: Dish[] }) {
  const { settings } = useApp()
  const credits = dishes
    .map((d) => ({ dish: d.name, photo: realPhotoOf(withMyPhoto(d, settings.my_photos)) }))
    .filter((c): c is { dish: string; photo: NonNullable<ReturnType<typeof realPhotoOf>> } => !!c.photo)
    .sort((a, b) => a.dish.localeCompare(b.dish, 'he'))
  if (credits.length === 0) return null
  return (
    <details style={{ marginTop: 10 }}>
      <summary className="field__hint" style={{ cursor: 'pointer' }}>
        קרדיטים לתמונות האמיתיות ({credits.length})
      </summary>
      <ul className="field__hint" style={{ margin: '6px 0 0', paddingInlineStart: 18, lineHeight: 1.7 }}>
        {credits.map(({ dish, photo }) => (
          <li key={dish}>
            {dish}: {photo.credit.creator ?? 'צלם לא ידוע'},{' '}
            <a href={photo.credit.landing} target="_blank" rel="noreferrer">
              {licenseLabel(photo.credit)}
            </a>
          </li>
        ))}
      </ul>
    </details>
  )
}

/**
 * One-time AI picture generation for every reservoir dish that doesn't have
 * a photo yet — never touches a dish that already has one, whether from a
 * previous run of this or a manually uploaded photo (FR: "one time only").
 */
function DishImagesSection({
  householdId,
  onToast,
}: {
  householdId: string
  onToast: (msg: string) => void
}) {
  const dishes = useLiveQuery(
    async () => alive(await db.dishes.where('household_id').equals(householdId).toArray()),
    [householdId],
  )
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [lastFailed, setLastFailed] = useState<string[]>([])
  const cancelRef = useRef(false)

  const missing = (dishes ?? []).filter((d) => !d.image_url)

  const run = async () => {
    if (!isSyncConfigured) {
      onToast('הסנכרון כבוי, אז אין גישה ל-AI. הגדר אותו קודם.')
      return
    }
    const targets = missing
    cancelRef.current = false
    setRunning(true)
    setProgress({ done: 0, total: targets.length })
    setLastFailed([])

    let made = 0
    const madeText = () => (made === 1 ? 'נוצרה תמונה אחת' : `נוצרו ${made} תמונות`)
    const failed: string[] = []
    // One request at a time, no artificial pause between them: as soon as
    // one dish's picture is done (success or failure), the next one starts.
    // Stops at the first "quota": Cloudflare's daily allowance is used up,
    // so every dish after it would fail the same way.
    let quota = false
    for (const dish of targets) {
      if (cancelRef.current) break
      const result = await generateDishImageWithAi(dish.name, dish.ingredients.map((ing) => ing.name))
      if ('image' in result) {
        await save('dishes', { ...dish, image_url: result.image })
        made++
      } else if (result.error === 'quota') {
        quota = true
        break
      } else {
        failed.push(dish.name)
      }
      setProgress((p) => ({ ...p, done: p.done + 1 }))
    }

    setRunning(false)
    setLastFailed(failed)
    if (quota) {
      onToast(`${madeText()}. ${dishImageErrorText('quota')}`)
    } else if (cancelRef.current) {
      onToast(`נעצר — ${madeText()}.`)
    } else if (failed.length === 0) {
      onToast(`הושלם — ${madeText()}.`)
    } else {
      onToast(`נוצרו ${made} מתוך ${targets.length}. ${failed.length} נכשלו — אפשר ללחוץ שוב כדי לנסות רק אותן.`)
    }
  }

  return (
    <div className="card">
      <span className="label">תמונות למנות (AI, חד פעמי)</span>
      <p className="field__hint" style={{ marginTop: 6, lineHeight: 1.6 }}>
        מייצר תמונה אמיתית לכל מנה שאין לה עדיין תמונה — לא נוגע במנה שכבר יש לה אחת,
        גם אם הועלתה ידנית. פועל רק כשהסנכרון דלוק.
      </p>

      {running ? (
        <>
          <p className="field__hint" style={{ marginTop: 10 }}>
            מייצר תמונה… {progress.done}/{progress.total}
          </p>
          <button
            className="btn btn--danger btn--block"
            style={{ marginTop: 8 }}
            onClick={() => {
              cancelRef.current = true
            }}
          >
            עצירה
          </button>
        </>
      ) : (
        <>
          <button
            className="btn btn--ghost btn--block"
            style={{ marginTop: 10 }}
            disabled={missing.length === 0}
            onClick={() => void run()}
          >
            {!dishes
              ? '\u00a0' // still reading them
              : missing.length === 0
              ? 'לכל המנות כבר יש תמונה'
              : missing.length === 1
                ? 'יצירת תמונה למנה אחת 🎨'
                : `יצירת תמונות ל־${missing.length} מנות 🎨`}
          </button>
          {lastFailed.length > 0 && (
            <p className="field__hint" style={{ marginTop: 8 }}>
              נכשלו בריצה האחרונה: {lastFailed.join(', ')}. שירות התמונות החינמי לפעמים נחסם
              זמנית בעומס — אפשר לנסות שוב בעוד כמה דקות.
            </p>
          )}
        </>
      )}
    </div>
  )
}

/** Where the pending login's address is kept (local meta), and for how long its code is good. */
const LOGIN_SENT_KEY = 'login_sent'
const LOGIN_CODE_MS = 60 * 60 * 1000

function SyncSection({ household }: { household: Household }) {
  const { state, pending, problem } = useSyncStatus()
  const [email, setEmail] = useState('')
  // The address a login email was sent to, while its code is still awaited.
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [loginCode, setLoginCode] = useState('')
  const [code, setCode] = useState('')
  const [signedInAs, setSignedInAs] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void currentUserEmail().then(setSignedInAs)
  }, [state])

  // Kept on the device, not only in state: going to the mail app for the code
  // can make an iPhone reload this one, and the code box has to still be here.
  useEffect(() => {
    void getMeta<{ email: string; at: number } | null>(LOGIN_SENT_KEY, null).then((kept) => {
      if (!kept || Date.now() - kept.at > LOGIN_CODE_MS) return
      setEmail(kept.email)
      setSentTo(kept.email)
    })
  }, [])

  /** Signs this very app in, where the email's link can only sign in the browser it opens. */
  const submitLoginCode = async () => {
    const client = await getSupabase()!
    const { error: err } = await client.auth.verifyOtp({ email: sentTo!, token: loginCode, type: 'email' })
    if (err) {
      throw new Error(
        err.code === 'otp_expired' ? 'הקוד לא נכון או שכבר לא בתוקף. אפשר לבקש מייל חדש ולנסות שוב.' : err.message,
      )
    }
    await setMeta(LOGIN_SENT_KEY, null)
    setSentTo(null)
    setLoginCode('')
    setSignedInAs(await currentUserEmail())
    void runSync()
  }

  const guard = async (fn: () => Promise<void>) => {
    setError(null)
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  if (!isSyncConfigured) {
    return (
      <div className="card">
        <span className="label">סנכרון</span>
        <p className="muted" style={{ marginTop: 6, lineHeight: 1.6 }}>
          הסנכרון כבוי — האפליקציה שומרת הכל על המכשיר הזה בלבד. כדי להדליק אותו צריך
          להזין מפתחות Supabase בקובץ <code>.env</code> ולבנות מחדש. עד אז הכל עובד, פשוט
          לא עובר בין מכשירים.
        </p>
      </div>
    )
  }

  const label: Record<typeof state, string> = {
    off: 'כבוי',
    signed_out: 'לא מחובר, נשמר רק במכשיר הזה',
    idle: 'מסונכרן',
    syncing: 'מסנכרן…',
    offline: 'אין רשת — נשמר מקומית',
    error: 'תקלה בסנכרון',
  }

  return (
    <div className="card">
      <div className="row row--between">
        <span className="label">סנכרון</span>
        <span className="muted">
          {label[state]}
          {/* Signed out, nothing is waiting to go anywhere. */}
          {pending > 0 && state !== 'signed_out' && ` · ${counted(pending, 'שינוי אחד ממתין', 'ממתינים')}`}
        </span>
      </div>
      {state === 'error' && (
        <p className="field__hint" style={{ marginTop: 6, lineHeight: 1.6 }}>
          {pending > 0
            ? 'השינויים שמורים בטלפון הזה, אבל חלק מהם עוד לא הגיעו לטלפון השני. האפליקציה תנסה שוב לבד.'
            : 'לא הצלחתי לקבל שינויים מהטלפון השני. האפליקציה תנסה שוב לבד.'}
          {problem && <span dir="ltr" style={{ display: 'block', textAlign: 'start' }}>{problem}</span>}
        </p>
      )}

      {!signedInAs ? (
        <>
          <div className="row" style={{ marginTop: 10, gap: 8 }}>
            <input
              className="field__input"
              type="email"
              inputMode="email"
              value={email}
              placeholder="המייל שלך"
              onChange={(e) => setEmail(e.target.value)}
            />
            <button
              className="btn btn--ghost"
              disabled={!email.includes('@') || busy}
              onClick={() =>
                void guard(async () => {
                  const client = await getSupabase()!
                  // Redirect back to wherever this was opened from — the deployed
                  // site or a local dev server — instead of relying solely on
                  // Supabase's dashboard "Site URL" default.
                  const { error: err } = await client.auth.signInWithOtp({
                    email,
                    options: { emailRedirectTo: window.location.origin + window.location.pathname },
                  })
                  if (err) throw err
                  setLoginCode('')
                  setSentTo(email)
                  await setMeta(LOGIN_SENT_KEY, { email, at: Date.now() })
                })
              }
            >
              התחברות
            </button>
          </div>
          {sentTo && (
            <>
              <p className="field__hint" style={{ lineHeight: 1.6 }}>
                נשלח מייל ל־{sentTo}. הקלד כאן את הקוד שבו. הקישור שבמייל מחבר רק את הדפדפן שהוא
                נפתח בו, אז באפליקציה ממסך הבית משתמשים בקוד בלי ללחוץ על הקישור.
              </p>
              <div className="row" style={{ gap: 8 }}>
                <input
                  className="field__input"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  dir="ltr"
                  aria-label="הקוד מהמייל"
                  placeholder="הקוד מהמייל"
                  value={loginCode}
                  onChange={(e) => setLoginCode(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && loginCode.length >= 6 && !busy) void guard(submitLoginCode)
                  }}
                />
                <button
                  className="btn btn--primary"
                  disabled={loginCode.length < 6 || busy}
                  onClick={() => void guard(submitLoginCode)}
                >
                  אישור
                </button>
              </div>
            </>
          )}
        </>
      ) : (
        <>
          <p className="field__hint" style={{ marginTop: 8 }}>
            מחובר כ־{signedInAs}
          </p>

          {/* This kitchen went up by itself on signing in; the other way in is a partner's code. */}
          <div className="stack" style={{ marginTop: 10 }}>
            <div className="row" style={{ gap: 8 }}>
              <input
                className="field__input"
                value={code}
                maxLength={6}
                placeholder="קוד הצטרפות"
                style={{ letterSpacing: '0.2em', textTransform: 'uppercase' }}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
              />
              <button
                className="btn btn--ghost"
                disabled={code.trim().length !== 6 || busy}
                onClick={() =>
                  void guard(async () => {
                    await joinHousehold(code)
                    notifyHouseholdChanged()
                  })
                }
              >
                הצטרף
              </button>
            </div>

            <div className="row">
              <button
                className="btn btn--sm btn--ghost"
                style={{ flex: 1 }}
                onClick={() => void runSync()}
              >
                סנכרון עכשיו
              </button>
              <button
                className="btn btn--sm btn--ghost"
                style={{ flex: 1 }}
                onClick={() => void guard(async () => {
                  await signOut()
                  setSignedInAs(null)
                })}
              >
                התנתקות
              </button>
            </div>
          </div>
        </>
      )}

      {error && <p className="field__error">{error}</p>}

      <p className="field__hint" style={{ marginTop: 10 }}>
        {signedInAs ? (
          <>
            קוד הצטרפות למטבח הזה:{' '}
            <strong style={{ letterSpacing: '0.15em' }}>{household.invite_code}</strong>
            {' — '}מסור אותו לבן/בת הזוג כדי שיצטרפו לאותו מאגר.
          </>
        ) : (
          'אחרי ההתחברות המטבח הזה יעלה לשרת לבד, ויופיע כאן קוד שאיתו אפשר להצטרף אליו.'
        )}
      </p>
    </div>
  )
}


function BackupSection({
  householdId,
  onToast,
}: {
  householdId: string
  onToast: (t: string) => void
}) {
  const [busy, setBusy] = useState(false)

  const exportJson = async () => {
    const payload = await exportLibrary(householdId)
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `meal-library-${toISODate(new Date())}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  const fileInputRef = useRef<HTMLInputElement>(null)
  const importJson = async (file: File) => {
    setBusy(true)
    try {
      const added = await importBackup(await file.text(), householdId)
      onToast(
        added.dishes + added.components > 0
          ? addedText(added.dishes, added.components)
          : 'הכל כבר נמצא במאגר',
      )
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'לא הצלחתי לקרוא את הקובץ')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card">
      <span className="label">גיבוי ומאגר</span>
      <div className="stack" style={{ marginTop: 10 }}>
        <button className="btn btn--ghost btn--block" onClick={() => void exportJson()}>
          שמירת גיבוי של המאגר לקובץ
        </button>
        <button
          className="btn btn--ghost btn--block"
          disabled={busy}
          onClick={() => fileInputRef.current?.click()}
        >
          שחזור מאגר מקובץ גיבוי
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,.json"
          style={{ display: 'none' }}
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = '' // lets the same file be picked again
            if (file) void importJson(file)
          }}
        />
        <button
          className="btn btn--ghost btn--block"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            const added = await importSeedLibrary(householdId)
            const parts: string[] = []
            if (added.dishes + added.components > 0) {
              parts.push(addedText(added.dishes, added.components))
            }
            if (added.backfilled > 0) {
              parts.push(`עודכנו מצרכים ב${added.backfilled === 1 ? 'פריט קיים אחד' : `־${added.backfilled} פריטים קיימים`}`)
            }
            onToast(parts.length ? parts.join(' · ') : 'הכל כבר במאגר ומעודכן')
            setBusy(false)
          }}
        >
          ייבוא מאגר ההתחלה ({SEED_COUNTS.dishes} מנות, {SEED_COUNTS.components} רכיבים)
        </button>
      </div>
      <p className="field__hint" style={{ marginTop: 8 }}>
        בגיבוי נשמרים המנות והרכיבים, בלי השבוע, ההיסטוריה וההגדרות. השחזור והייבוא מוסיפים רק מה שחסר, לפי שם, ולא משנים את המנות הקיימות. ייבוא מאגר
        ההתחלה גם משלים מצרכים חסרים בפריטים שכבר יובאו.
      </p>
    </div>
  )
}

/** "23.12", for a list where the year is always clear. */
const shortDate = (iso: string) => {
  const [, month, day] = iso.split('-').map(Number)
  return `${day}.${month}`
}

/** FR-5.6 — what was cooked, when, and how often over the last three months. */
function HistorySection({ householdId }: { householdId: string }) {
  // No defaults: undefined while loading, so "עוד לא בושל כלום" and "פריט שנמחק"
  // never flash over a history that is there.
  const history = useLiveQuery(
    async () => alive(await db.cookHistory.where('household_id').equals(householdId).toArray()),
    [householdId],
  )
  // Deleted ones too: what was cooked keeps its name after it leaves the library.
  const dishes = useLiveQuery(
    () => db.dishes.where('household_id').equals(householdId).toArray(),
    [householdId],
  )
  const components = useLiveQuery(
    () => db.components.where('household_id').equals(householdId).toArray(),
    [householdId],
  )

  const today = toISODate(new Date())

  const rows = useMemo(() => {
    const nameOf = new Map<string, string>()
    for (const d of dishes ?? []) nameOf.set(d.id, d.name)
    for (const c of components ?? []) nameOf.set(c.id, c.name)

    const recent = (history ?? []).filter((h) => daysBetween(h.cooked_on, today) <= 92)
    const grouped = new Map<string, { id: string; name: string; count: number; last: string; type: string }>()
    for (const h of recent) {
      const key = h.entity_id
      const existing = grouped.get(key)
      if (existing) {
        existing.count++
        if (h.cooked_on > existing.last) existing.last = h.cooked_on
      } else {
        grouped.set(key, {
          id: key,
          name: nameOf.get(h.entity_id) ?? 'פריט שנמחק',
          count: 1,
          last: h.cooked_on,
          type: h.entity_type,
        })
      }
    }
    return [...grouped.values()].sort((a, b) => b.last.localeCompare(a.last))
  }, [history, dishes, components, today])

  const excluded = useMemo(
    () => [
      ...alive(dishes).filter((d) => d.is_excluded).map((d) => ({ id: d.id, name: d.name, kind: 'dish' as const })),
      ...alive(components)
        .filter((c) => c.is_excluded)
        .map((c) => ({ id: c.id, name: c.name, kind: 'component' as const })),
    ],
    [dishes, components],
  )

  if (!history || !dishes || !components) return null

  return (
    <div>
      {excluded.length > 0 && (
        <div className="card">
          <span className="label">כבויים</span>
          <div className="stack" style={{ marginTop: 8 }}>
            {excluded.map((item) => (
              <div key={item.id} className="row row--between">
                <span style={{ fontSize: 16.5 }}>{item.name}</span>
                <button
                  className="btn btn--sm btn--ghost"
                  onClick={async () => {
                    if (item.kind === 'dish') {
                      const dish = (dishes ?? []).find((d) => d.id === item.id)
                      if (dish) await save('dishes', { ...dish, is_excluded: false, is_active: true })
                    } else {
                      const comp = (components ?? []).find((c) => c.id === item.id)
                      if (comp) await save('components', { ...comp, is_excluded: false, is_active: true })
                    }
                  }}
                >
                  החזרה
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {rows.length === 0 ? (
        <EmptyState
          icon="🗓️"
          title="עוד לא בושל כלום"
          body='אחרי שתסמן בישול כ"בושל", הוא יופיע כאן — וגם ייכנס לצינון כדי שלא יחזור מיד.'
        />
      ) : (
        <>
          <Notice>שלושת החודשים האחרונים. הצינון מחושב מהתאריך האחרון בכל שורה.</Notice>
          {rows.map((row) => (
            <div key={row.id} className="list-row">
              <span className="list-row__name">{row.name}</span>
              <span className="item__qty">
                {row.type !== 'dish' && `${COMPONENT_LABEL[row.type as 'protein']} · `}
                {row.count === 1 ? 'פעם אחת' : `${row.count} פעמים`}
                {` · ${row.last === today ? 'היום' : shortDate(row.last)}`}
              </span>
            </div>
          ))}
        </>
      )}
    </div>
  )
}
