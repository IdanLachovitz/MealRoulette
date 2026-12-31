import { useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { save } from '../db/repo'
import { useApp } from '../state'
import { useToday } from '../components/useToday'
import { dayBands } from '../engine/dayBands'
import { CoverDaysStepper, FoldCard, Notice, Sheet, Stepper, Switch, coverLimitHint } from '../components/ui'
import { FitLine } from '../components/FitLine'
import { Icon } from '../components/Icon'
import { useIsDesktop } from '../components/device'
import { AmountsCheck } from '../components/AmountsCheck'
import { AskCooked } from '../components/AskCooked'
import { useComboPictures } from '../components/comboPlate'
import type { CookPicture } from '../components/comboPlate'
import { DishPicture, PlatePicture } from '../components/DishArt'
import { useSlidingPill } from '../components/GlassSegmented'
import { HeaderActions, HeaderSubtitle, useWallpaper } from '../components/shell'
import { PickDishSheet } from './PickDishSheet'
import { cookIngredients, RecipeSteps } from './AiRecipeSheet'
import { CookMode } from './CookMode'
import { dishPhotoUrl } from '../db/photos'
import { comboFoods } from '../engine/comboPhoto'
import { generateDishRecipe, type LinkedRecipe } from '../sync/ai'
import { linkedRecipe, writtenRecipe } from '../services/recipes'
import { RecipeLink } from '../components/RecipeLink'
import { addDays, dayName, dayOfMonth, formatMinutes, formatWeekRange, parseISODate, toISODate } from '../engine/dates'
import { coverLimit, MAX_COVER_DAYS } from '../engine/coverage'
import { soaksOvernight } from '../engine/soak'
import { counted } from '../engine/words'
import { stretchSuggestion } from '../engine/stretch'
import type { StretchSuggestion } from '../engine/stretch'
import { spreadEvenly } from '../engine/planner'
import type { Notice as PlanNotice } from '../engine/planner'
import {
  currentWeekStart,
  deleteSession,
  ensureWeekPlan,
  markCooked,
  runPlanningWizard,
  sessionDiners,
  applyPrepTime,
  setCoversDays,
  setDayRole,
  snapshotWeek,
  stepSessionDiners,
  undoSince,
  refreshListsFor,
  weekView,
} from '../services/week'
import type { CookDayChoice, CookSession, DaySlot, Dish, PlanningParams, WeekPlan } from '../types'

/** The one-letter day names on the day strip: א׳ for Sunday through ש׳ for Saturday. */
const DAY_LETTERS = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳']

/** How far a finger has to travel sideways on the day card to change the day. */
const SWIPE_PX = 50

export function WeekScreen({
  householdId,
  onGoToRoulette,
  weekOffset,
  onWeekOffsetChange,
}: {
  householdId: string
  /** `date`: the empty day the spin is for, so the roulette can fill it directly. */
  onGoToRoulette: (date?: string) => void
  /** 0 = the real current week, 1 = next week, -1 = last week. Lifted to the
   *  app shell so the week stays put while other tabs are visited. */
  weekOffset: number
  onWeekOffsetChange: (offset: number) => void
}) {
  const { settings, toast, resolvedTheme } = useApp()
  const desktop = useIsDesktop()
  const comboPicture = useComboPictures(resolvedTheme === 'dark')
  /** The week asked for. What's shown is `plan`, below. */
  const [opened, setOpened] = useState<WeekPlan | null>(null)
  const [wizardOpen, setWizardOpen] = useState(false)
  const [notices, setNotices] = useState<PlanNotice[]>([])
  // Stores only the id, not a snapshot of the session — CookSession objects
  // change (is_cooked, is_locked, note…) while the sheet is open, and a
  // captured copy would keep showing stale state until the sheet is closed
  // and reopened. Deriving the live row from sessionById on every render
  // keeps the open sheet in sync with whatever the card just did.
  const [editingId, setEditingId] = useState<string | null>(null)
  /** The cook open in cooking mode, straight from the day's "התחל לבשל". */
  const [cookingId, setCookingId] = useState<string | null>(null)
  const [amountsOpen, setAmountsOpen] = useState(false)
  const [chooserDate, setChooserDate] = useState<string | null>(null)
  const [pickingDate, setPickingDate] = useState<string | null>(null)
  // Whether the "spin or pick" chooser opened the dish list, so its back button
  // returns there. The day card's own button opens it straight.
  const [pickedInChooser, setPickedInChooser] = useState(false)
  // The day the card shows. Null means "the default": today on the current
  // week, the first day on any other.
  const [selDate, setSelDate] = useState<string | null>(null)
  // Taps on the cooked check while the last one is still saving are dropped:
  // markCooked also writes the cook history, and overlapping toggles could
  // land out of order and leave the check showing the wrong state.
  const [cookedBusy, setCookedBusy] = useState(false)
  const toggleCooked = async (s: CookSession) => {
    if (cookedBusy) return
    setCookedBusy(true)
    try {
      await markCooked(householdId, s, !s.is_cooked)
    } finally {
      setCookedBusy(false)
    }
  }

  const toggleLocked = async (s: CookSession) => {
    await save('cook_sessions', { ...s, is_locked: !s.is_locked })
    // An icon alone doesn't say what the lock is for.
    toast(
      s.is_locked
        ? 'הנעילה בוטלה'
        : s.covers_days > 1
          ? 'המנה והשאריות שלה נעולות, תכנון מחדש לא ישנה אותן 🔒'
          : 'המנה נעולה, תכנון מחדש לא ישנה אותה 🔒',
    )
  }

  /** With an undo: on a cook day this takes the dish off the week. */
  const markNotCooking = async (d: DaySlot) => {
    const before = await snapshotWeek(d.week_plan_id)
    await setDayRole(d, 'none')
    const undo = await undoSince(before)
    toast(`לא מבשלים ב${dayName(d.date)}`, { label: 'בטל', onAction: () => void undo() })
  }

  const today = useToday()
  const realWeekStart = currentWeekStart(settings)
  const weekStart = addDays(realWeekStart, weekOffset * 7)

  useEffect(() => {
    // Two quick taps on the week arrows: only the last week asked for counts,
    // whichever of them finishes loading last.
    let cancelled = false
    void ensureWeekPlan(householdId, weekStart, settings).then((p) => {
      if (!cancelled) setOpened(p)
    })
    return () => {
      cancelled = true
    }
  }, [householdId, weekStart, settings])

  // Everything about the week in one read, its plan row included: useLiveQuery
  // goes on giving the last week until the next one is read, so the dates, the
  // days and the cooks on screen always belong together and change together.
  const week = useLiveQuery(async () => (opened ? await weekView(opened.id) : undefined), [opened?.id])
  const plan = week?.plan
  const days = week?.days
  const sessions = week?.sessions

  // A different week starts back on its default day, without what the planner
  // had to say about the last one.
  useEffect(() => {
    setSelDate(null)
    setNotices([])
  }, [plan?.id])

  // No defaults: undefined while loading, so a cook isn't called "מנה שנמחקה"
  // and the library isn't called empty before they're in.
  const dishes = useLiveQuery(
    () => db.dishes.where('household_id').equals(householdId).toArray(),
    [householdId],
  )

  const components = useLiveQuery(
    () => db.components.where('household_id').equals(householdId).toArray(),
    [householdId],
  )

  const dishById = useMemo(() => new Map((dishes ?? []).map((d) => [d.id, d])), [dishes])
  const compById = useMemo(
    () => new Map((components ?? []).map((c) => [c.id, c])),
    [components],
  )
  const sessionById = useMemo(
    () => new Map((sessions ?? []).map((s) => [s.id, s])),
    [sessions],
  )
  const editing = editingId ? (sessionById.get(editingId) ?? null) : null
  const cooking = cookingId ? (sessionById.get(cookingId) ?? null) : null
  const cookingDish = cooking?.dish_id ? dishById.get(cooking.dish_id) : undefined

  const describe = (session: CookSession | undefined): string => {
    if (!session) return ''
    if (session.source_type === 'dish') {
      return dishById.get(session.dish_id ?? '')?.name ?? 'מנה שנמחקה'
    }
    return [session.protein_id, session.carb_id, session.veg_id]
      .map((id) => (id ? compById.get(id)?.name : null))
      .filter(Boolean)
      .join(' + ')
  }

  /**
   * What to draw for a session. A combo has no dish row and so no photo: it
   * gets the roulette's plate with its foods on it (comboPlate.ts).
   */
  const pictureFor = (session: CookSession | undefined): ShownPicture | null => {
    if (!session) return null
    if (session.source_type === 'dish') {
      const dish = dishById.get(session.dish_id ?? '')
      if (!dish) return null
      return {
        name: dish.name,
        ingredients: dish.ingredients.map((i) => i.name),
        imageUrl: dishPhotoUrl(dish, settings),
      }
    }
    const foods = comboFoods(session, compById)
    if (foods.length === 0) return null
    return {
      name: foods.map((f) => f.name).join(' + '),
      ingredients: foods.flatMap((f) => f.ingredients),
      ...comboPicture(foods),
    }
  }

  // The whole week's plates, not just the ones on screen, so moving to another
  // day finds its picture ready.
  useEffect(() => {
    sessions?.forEach(pictureFor)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessions, compById])

  const sortedDays = useMemo(
    () => [...(days ?? [])].sort((a, b) => a.date.localeCompare(b.date)),
    [days],
  )
  const sortedSessions = useMemo(
    () => [...(sessions ?? [])].sort((a, b) => a.cook_date.localeCompare(b.cook_date)),
    [sessions],
  )

  // FR-9.3 — dishes that keep longer than they're planned for, next to an
  // empty day: "cook a bigger batch and cover tomorrow too". A dismissed
  // offer stays dismissed for this visit to the screen.
  const [dismissedStretch, setDismissedStretch] = useState<Set<string>>(() => new Set())
  const stretches = useMemo(
    () =>
      sortedSessions
        // Too late to cook more of what was made on a day gone by.
        .filter((s) => !dismissedStretch.has(s.id) && s.cook_date >= today)
        .map((s) => stretchSuggestion(s, s.dish_id ? dishById.get(s.dish_id) : undefined, sortedDays))
        .filter((s): s is StretchSuggestion => !!s),
    [sortedSessions, sortedDays, dishById, dismissedStretch, today],
  )

  const tomorrow = addDays(today, 1)

  const selIndex = (() => {
    const chosen = sortedDays.findIndex((d) => d.date === selDate)
    if (chosen >= 0) return chosen
    const todayIndex = sortedDays.findIndex((d) => d.date === today)
    return todayIndex >= 0 ? todayIndex : 0
  })()
  const day: DaySlot | undefined = sortedDays[selIndex]
  const nextDay: DaySlot | undefined = sortedDays[selIndex + 1]
  const loading = !plan || !day || !dishes || !components
  // Here and not next to the strip's markup: hooks have to run before the early
  // returns below. No day until everything is in: the strip isn't on screen
  // before that, and the pill is only placed when the day changes.
  const strip = useSlidingPill(loading ? undefined : day.date, setSelDate, 'day-strip__pill')
  const sessionOf = (d: DaySlot | undefined) =>
    d?.cook_session_id ? sessionById.get(d.cook_session_id) : undefined
  const session = sessionOf(day)
  const pic = pictureFor(session)
  const nextPic = pictureFor(sessionOf(nextDay))

  // The selected day's dish is the wallpaper; a day with nothing on it gets
  // the plain gradient. A plate still being drawn leaves the last one up.
  useWallpaper(loading || (pic?.backdrop && !pic.imageUrl) ? null : [pic?.imageUrl])

  // Moving between days deals the cards: the new one comes in from the side
  // you're moving toward (the next day waits on the left, where it peeks
  // in), and a copy of the old one slides out the other way. The direction is
  // worked out during render, from the index the card showed last time, so
  // the new card's very first frame already has its entrance; a later effect
  // would let it flash in place first.
  const shown = useRef<{ date: string; index: number; pic: ShownPicture | null } | null>(null)
  const dealDir = useRef<'next' | 'prev' | null>(null)
  const leaving = useRef<{ date: string; pic: ShownPicture | null; dir: 'next' | 'prev' } | null>(null)
  const [, clearLeaving] = useState(0)
  if (day && shown.current?.date !== day.date) {
    const last = shown.current
    // A different week starts fresh rather than dealing from the old week.
    if (last && sortedDays.some((d) => d.date === last.date)) {
      dealDir.current = selIndex > last.index ? 'next' : 'prev'
      leaving.current = { date: last.date, pic: last.pic, dir: dealDir.current }
    } else {
      dealDir.current = null
      leaving.current = null
    }
    shown.current = { date: day.date, index: selIndex, pic }
  } else if (day && shown.current) {
    // Same day, but its photo may have just loaded or changed.
    shown.current.pic = pic
  }
  useEffect(() => {
    if (!leaving.current) return
    const t = window.setTimeout(() => {
      leaving.current = null
      clearLeaving((n) => n + 1)
    }, 450)
    return () => window.clearTimeout(t)
  }, [day?.date])

  const goToDay = (index: number) => {
    const target = sortedDays[Math.max(0, Math.min(sortedDays.length - 1, index))]
    if (target) setSelDate(target.date)
  }

  // A sideways swipe on the card moves a day. In right-to-left the next day
  // waits on the left, so pulling the card rightwards brings it in.
  const swipeStart = useRef<{ x: number; y: number } | null>(null)
  const swiped = useRef(false)
  const onCardPointerDown = (e: ReactPointerEvent) => {
    swipeStart.current = { x: e.clientX, y: e.clientY }
    swiped.current = false
  }
  const onCardPointerUp = (e: ReactPointerEvent) => {
    const start = swipeStart.current
    swipeStart.current = null
    if (!start) return
    const dx = e.clientX - start.x
    const dy = e.clientY - start.y
    if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(dy)) return
    // The card's own button would otherwise also take this as a tap.
    swiped.current = true
    goToDay(selIndex + (dx > 0 ? 1 : -1))
  }
  const unlessSwiped = (fn: () => void) => () => {
    if (swiped.current) {
      swiped.current = false
      return
    }
    fn()
  }

  const runWizard = async (params: PlanningParams) => {
    if (!plan) return
    const result = await runPlanningWizard(householdId, plan, params, settings)
    setNotices(result.notices)
    setWizardOpen(false)
    const { made } = result
    if (made === 0) {
      toast('לא שיניתי את השבוע')
      return
    }
    toast(made === 1 ? 'נוצר בישול אחד' : `נוצרו ${made} בישולים`, {
      label: 'בטל',
      onAction: () => {
        setNotices([])
        void result.undo()
      },
    })
  }

  // The days the wizard shows: from today on. It may fill the ones not marked
  // "not cooking" and without a cook that stays (a locked one, or one already made).
  const wizardDays = sortedDays.filter((d) => d.date >= today).map((d) => {
    const cook = sortedSessions.find((s) => s.cook_date === d.date)
    const feeding = d.cook_session_id ? sessionById.get(d.cook_session_id) : undefined
    const taken: WizardDay['taken'] =
      d.role === 'none'
        ? 'לא מבשלים'
        : cook?.is_cooked
          ? 'כבר בושל'
          : cook?.is_locked
            ? 'בישול נעול'
            : d.role === 'leftovers' && (feeding?.is_cooked || feeding?.is_locked)
              ? 'שאריות'
              : null
    return { date: d.date, taken }
  })
  const canPlan = wizardDays.some((d) => !d.taken)

  const openPicker = (date: string) => {
    setPickedInChooser(false)
    setPickingDate(date)
  }

  const weekArrows = (
    <HeaderActions>
      <button
        type="button"
        className="btn btn--glass btn--icon"
        aria-label="שבוע קודם"
        disabled={weekOffset <= -1}
        onClick={() => onWeekOffsetChange(weekOffset - 1)}
      >
        <Icon name="prev" size={22} />
      </button>
      <button
        type="button"
        className="btn btn--glass btn--icon"
        aria-label="שבוע הבא"
        disabled={weekOffset >= 1}
        onClick={() => onWeekOffsetChange(weekOffset + 1)}
      >
        <Icon name="next" size={22} />
      </button>
    </HeaderActions>
  )

  if (loading) return <>{weekArrows}<div className="muted">טוען…</div></>

  const libraryEmpty = dishes.filter((d) => !d.deleted_at).length === 0
  const kind = day.role

  // "היום, ראשון" / "מחר, שני" / "שלישי, שאריות" — the line above the dish name.
  const when = [
    day.date === today ? `היום, ${dayName(day.date)}` : day.date === tomorrow ? `מחר, ${dayName(day.date)}` : `${dayName(day.date)} ${dayOfMonth(day.date)}`,
    kind === 'leftovers' ? 'שאריות' : null,
  ]
    .filter(Boolean)
    .join(', ')

  const title =
    kind === 'none'
      ? 'לא מבשלים'
      : kind === 'empty'
        ? day.date < today
          ? 'לא נבחרה מנה'
          : 'עוד לא נבחרה מנה'
        : describe(session)

  const dayCls = ['day-card']
  if (hasPhoto(pic)) dayCls.push('day-card--photo')
  else dayCls.push('glass')
  if (kind === 'leftovers') dayCls.push('day-card--leftovers')
  if (kind === 'empty') dayCls.push('day-card--open')
  if (dealDir.current) dayCls.push(`day-card--in-${dealDir.current}`)
  const gone = leaving.current

  /** Straight into the steps. With no recipe there are none, so the dish's page opens, where one can be made. */
  const startCooking = (s: CookSession) => {
    const dish = s.dish_id ? dishById.get(s.dish_id) : undefined
    if (dish?.recipe?.steps.length) return setCookingId(s.id)
    setEditingId(s.id)
    toast('אין עדיין מתכון למנה הזו')
  }

  // A dish on a day that has passed can only be looked at: too late to start
  // cooking it or to change it.
  const done = day.date < today && !!session && (kind === 'cook' || kind === 'leftovers')
  // A day that has passed with nothing on it: too late to plan it, as in the
  // "assign to day" window (AssignSheet).
  const missed = day.date < today && (kind === 'empty' || kind === 'none')
  // And one still ahead can be changed, but not started.
  const ahead = day.date > today && kind === 'cook'

  // What the buttons under the card do, by the kind of day it is.
  const actions: {
    primary: string
    onPrimary: () => void
    /** The dark, filled button is for cooking; everything else is glass. */
    strong: boolean
    /** A cook day has one more, the dish's page, between the other two. */
    onDetails?: () => void
    /** The second button; a day that has passed has none. */
    secIcon?: 'swap' | 'wheel'
    secLabel?: string
    /** Set when the second button is as much a choice as the first: it gets this text and the same size. */
    secText?: string
    onSecondary?: () => void
  } = done
    ? { primary: 'פרטי המנה', onPrimary: () => session && setEditingId(session.id), strong: false }
    : ahead
      ? {
          primary: 'פרטי המנה',
          onPrimary: () => session && setEditingId(session.id),
          strong: false,
          secIcon: 'swap',
          secLabel: 'החלף מנה',
          onSecondary: () => setChooserDate(day.date),
        }
    : kind === 'cook'
      ? {
          primary: 'התחל לבשל',
          onPrimary: () => session && startCooking(session),
          strong: true,
          onDetails: () => session && setEditingId(session.id),
          secIcon: 'swap',
          secLabel: 'החלף מנה',
          onSecondary: () => setChooserDate(day.date),
        }
      : kind === 'leftovers'
        ? {
            primary: 'פרטי המנה',
            onPrimary: () => session && setEditingId(session.id),
            strong: false,
            // The same arrows as on a cook day: either way another dish takes the
            // day. It was a pan ("cook after all"), which read as a different button.
            secIcon: 'swap',
            secLabel: 'בכל זאת לבשל',
            // Cooking on a leftovers day: once a dish is on it, the earlier
            // cook stops covering it (relayoutDays never covers a cook day).
            onSecondary: () => setChooserDate(day.date),
          }
        : kind === 'empty'
          ? {
              primary: 'בחר מהמאגר',
              onPrimary: () => openPicker(day.date),
              strong: false,
              secIcon: 'wheel',
              secText: 'רולטה',
              secLabel: `סובב ל${dayName(day.date)}`,
              onSecondary: () => onGoToRoulette(day.date),
            }
          : {
              primary: 'בכל זאת לבשל',
              onPrimary: () => void setDayRole(day, 'empty'),
              strong: false,
              secIcon: 'wheel',
              secLabel: `סובב ל${dayName(day.date)}`,
              onSecondary: () => {
                void setDayRole(day, 'empty')
                onGoToRoulette(day.date)
              },
            }

  return (
    <div className="week">
      {weekArrows}
      <HeaderSubtitle>
        <FitLine as="span" className="topbar__dates" text={formatWeekRange(plan.week_start_date)} />
      </HeaderSubtitle>

      {/* The seven days as one row of tabs. A caramel band behind
          the days shows what each cook covers, its leftovers included. A day
          with no dish has nothing. */}
      <div {...strip.bar} className="day-strip glass" role="tablist" aria-label="ימי השבוע">
        {dayBands(sortedDays).map((b) => (
          <span
            key={b.first}
            className="day-strip__band"
            style={{ gridColumn: `${b.first + 1} / ${b.last + 2}` }}
            aria-hidden="true"
          />
        ))}
        {strip.pill}
        {sortedDays.map((d) => {
          const on = d.date === strip.shown
          return (
            <button
              key={d.id}
              ref={strip.itemRef(d.date)}
              type="button"
              role="tab"
              className={`day-strip__day${d.date === today ? ' day-strip__day--today' : ''}`}
              aria-selected={on}
              aria-label={`יום ${dayName(d.date)} ${dayOfMonth(d.date)}`}
              // For the keyboard; a pointer has already chosen by now.
              onClick={() => strip.choose(d.date)}
            >
              <span className="day-strip__letter">
                {desktop ? dayName(d.date) : DAY_LETTERS[parseISODate(d.date).getDay()]}
              </span>
              <span className="day-strip__num">{dayOfMonth(d.date)}</span>
              {/* A desktop has the width to show the whole week at once:
                  each day's tab carries its dish. */}
              {desktop && <DayTile role={d.role} past={d.date < today} pic={pictureFor(sessionOf(d))} />}
            </button>
          )
        })}
      </div>

      {/* Only a box on a phone lying on its side, which has room for one message
          at a time: closing it brings up the one before. */}
      <div className="week__notices">
      <AmountsCheck
        householdId={householdId}
        dishes={[...dishById.values()]}
        open={amountsOpen}
        onOpenChange={setAmountsOpen}
      />

      {notices.map((n) => (
        <Notice
          key={n.code}
          warn={n.code !== 'cooldown_relaxed' && n.code !== 'cycle_restarted'}
          onDismiss={() => setNotices((prev) => prev.filter((x) => x.code !== n.code))}
        >
          {n.message}
        </Notice>
      ))}

      {stretches.map(({ session: s, date, coversDays }) => (
        <Notice
          key={s.id}
          onDismiss={() => setDismissedStretch((prev) => new Set(prev).add(s.id))}
        >
          המנה {dishById.get(s.dish_id!)?.name} מספיקה ליותר מיום אחד. אפשר להכין כמות גדולה יותר ב
          {dayName(s.cook_date)} ולכסות גם את {dayName(date)}.{' '}
          <button
            type="button"
            className="btn btn--sm btn--primary"
            style={{ marginTop: 6 }}
            onClick={() => {
              void setCoversDays(s, coversDays, settings)
              toast(`${dayName(date)} מכוסה בשאריות, ורשימת הקניות עודכנה`)
            }}
          >
            להכין יותר 🍲
          </button>
        </Notice>
      ))}
      </div>

      {/* The selected day as one big card, with the next day peeking out on
          the left. Tapping anywhere on the card opens the cooking; a swipe or
          the tabs above move between days.
          The two wrappers are only boxes on a desktop, where the details sit
          beside the photo; on a phone they're display: contents. */}
      <div className="week__day">
      <div className="day-stage">
        {nextDay && (
          <div key={nextDay.date} className="day-peek" aria-hidden="true">
            {nextPic && hasPhoto(nextPic) && <CardPhoto pic={nextPic} />}
          </div>
        )}

        {gone && (
          <div
            key={`out-${gone.date}`}
            className={`day-card day-card--out-${gone.dir}${hasPhoto(gone.pic) ? ' day-card--photo' : ' glass'}`}
            aria-hidden="true"
          >
            {gone.pic && hasPhoto(gone.pic) && <CardPhoto className="day-card__img" pic={gone.pic} />}
          </div>
        )}

        <div
          key={day.date}
          className={dayCls.join(' ')}
          onPointerDown={onCardPointerDown}
          onPointerUp={onCardPointerUp}
          onPointerCancel={() => (swipeStart.current = null)}
        >
          {/* On a desktop the photo is shown whole; one of another shape (an
              upload) gets a blur of itself round it instead of bare strips. */}
          {desktop && pic?.imageUrl && !pic.backdrop && <img className="day-card__fill" src={pic.imageUrl} alt="" />}
          {pic && hasPhoto(pic) ? (
            <CardPhoto className="day-card__img" pic={pic} name={pic.name} />
          ) : pic ? (
            <div className="day-card__icon" aria-hidden="true">
              <Icon name="dish" size={48} />
            </div>
          ) : null}

          {kind === 'none' && (
            <div className="day-card__icon" aria-hidden="true">
              <Icon name="bedtime" size={48} />
            </div>
          )}

          {kind === 'empty' && missed ? (
            <div className="day-card__icon" aria-hidden="true">
              <Icon name="calendar" size={48} />
            </div>
          ) : kind === 'empty' ? (
            // Just a plus: the two ways to choose are the buttons under the card,
            // and it asks which of them.
            <button
              type="button"
              className="day-card__tap day-card__add"
              aria-label={`הוספת מנה ל${dayName(day.date)}`}
              onClick={unlessSwiped(() => setChooserDate(day.date))}
            >
              <Icon name="add" size={48} />
            </button>
          ) : (
            session && (
              <button
                type="button"
                className="day-card__tap"
                aria-label={`פתיחת ${title}`}
                onClick={unlessSwiped(() => setEditingId(session.id))}
              />
            )
          )}

          {/* Marking the meal done right from the card, without opening it.
              Neither this nor the lock is on a day that has passed, and a meal
              still ahead can't have been made; one marked anyway can be unmarked. */}
          {session && !done && (session.cook_date <= today || session.is_cooked) && (kind === 'cook' || kind === 'leftovers') && (
            <button
              type="button"
              className="day-card__check glass"
              aria-pressed={session.is_cooked}
              aria-label={session.is_cooked ? 'ביטול סימון בושל' : 'סימון כבושל'}
              onClick={() => void toggleCooked(session)}
            >
              <Icon name="check" size={20} strokeWidth={2.4} />
            </button>
          )}
          {/* Leftovers show the dish in full colour, like the day it was
              cooked; this tag is what tells the two apart. */}
          {kind === 'leftovers' && (
            <span className="day-card__tag">שאריות</span>
          )}
          {/* Keeps the dish where it is when the week is planned again. */}
          {session && !done && (kind === 'cook' || kind === 'leftovers') && (
            <button
              type="button"
              className="day-card__check day-card__check--lock glass"
              aria-pressed={session.is_locked}
              aria-label={session.is_locked ? 'ביטול נעילה' : 'נעילת המנה לשבוע'}
              onClick={() => void toggleLocked(session)}
            >
              <Icon name={session.is_locked ? 'lock' : 'lockOpen'} size={20} />
            </button>
          )}
        </div>
      </div>

      <div className="week__side">
      <section key={day.date} className="day-info" aria-live="polite">
        <p className="day-info__when">{when}</p>
        <FitLine as="h2" className="day-info__title" text={title} />
        {session && (kind === 'cook' || kind === 'leftovers') && (
          <div className="meta">
            <span>
              <Icon name="people" size={18} />
              {/* People at the table, as on the dish's page. Not session.servings, the
                  portions of all its days together: 2 people for 2 days read as 4.
                  A dish always made in one amount says nothing about who eats. */}
              {session.dish_id && dishById.get(session.dish_id)?.fixed_servings
                ? settings.default_diners
                : sessionDiners(session, settings)}
            </span>
            <span>
              <Icon name="clock" size={18} />
              {kind === 'leftovers' ? 'רק לחמם' : formatMinutes(session.estimated_minutes)}
            </span>
            {kind === 'cook' && session.covers_days > 1 && <span>ל־{session.covers_days} ימים</span>}
            {kind === 'cook' && !session.is_cooked && soaksOvernight(dishById.get(session.dish_id ?? '')?.recipe) && (
              <span>השריה בלילה שלפני</span>
            )}
            {session.is_cooked && <span>בושל ✓</span>}
          </div>
        )}
      </section>

      {libraryEmpty ? (
        <Notice warn>
          המאגר ריק, אז אי אפשר לתכנן עדיין. הוסף מנה במסך המאגר, שם וזמן הכנה מספיקים.
        </Notice>
      ) : missed ? (
        kind === 'empty' ? (
          // Too late to plan, but what was made can still be written down.
          <div className="day-actions">
            <button type="button" className="btn btn--glass btn--lg" onClick={() => openPicker(day.date)}>
              מה בישלנו?
            </button>
          </div>
        ) : (
          <p className="field__hint">היום הזה כבר עבר, אז אי אפשר לשבץ בו מנה.</p>
        )
      ) : (
        // Keyed by the kind of day, so each kind has buttons of its own. Kept from
        // one day to the next, the white "התחל לבשל" stretched into the next
        // day's wide glass button and faded to it, its text unreadable meanwhile.
        <div key={done ? 'done' : ahead ? 'ahead' : kind} className="day-actions">
          <button
            type="button"
            className={`btn ${actions.strong ? 'btn--primary' : 'btn--glass'} btn--lg`}
            onClick={actions.onPrimary}
          >
            {actions.primary}
          </button>
          {actions.onDetails && (
            <button type="button" className="btn btn--glass btn--lg" onClick={actions.onDetails}>
              פרטי המנה
            </button>
          )}
          {actions.secIcon && (
            <button
              type="button"
              className={`btn btn--glass btn--lg${actions.secText ? '' : ' btn--icon'}`}
              aria-label={actions.secText ? `${actions.secText}, ${actions.secLabel}` : actions.secLabel}
              title={actions.secLabel}
              onClick={actions.onSecondary}
            >
              {actions.secText}
              <Icon name={actions.secIcon} size={24} />
            </button>
          )}
        </div>
      )}

      <div className="week-links">
        {/* Not on a day that has passed: there's nothing left to decide about it. */}
        {kind !== 'none' && day.date >= today && (
          // Short, so both buttons fit on one row and the photo above keeps its size.
          <button
            type="button"
            className="btn btn--glass"
            aria-label="לא מבשלים ביום הזה"
            title="לא מבשלים ביום הזה"
            onClick={() => void markNotCooking(day)}
          >
            לא מבשלים
          </button>
        )}
        {!libraryEmpty && canPlan && (
          <button type="button" className="btn btn--glass" onClick={() => setWizardOpen(true)}>
            {/* Mid-week it plans what's left of it, and says so. */}
            {sortedDays[0].date < today ? 'תכנן לי את המשך השבוע' : 'תכנן לי את השבוע'}
            <Icon name="sparkle" size={18} />
          </button>
        )}
      </div>
      </div>
      </div>

      {/* A dish whose day passed unmarked: was it made? */}
      <AskCooked
        householdId={householdId}
        hold={amountsOpen || wizardOpen || !!editing || !!cooking || !!chooserDate || !!pickingDate}
        nameOf={(s) => (s.dish_id && !dishById.has(s.dish_id) ? '' : describe(s))}
        pictureOf={pictureFor}
      />

      {wizardOpen && (
        <PlanningWizard
          // As stored now, so it starts from what was chosen last.
          initial={plan.planning_params}
          weekDays={wizardDays}
          onClose={() => setWizardOpen(false)}
          onRun={runWizard}
        />
      )}

      {editing && (
        <SessionSheet
          session={editing}
          title={describe(editing)}
          picture={pictureFor(editing)}
          dish={editing.dish_id ? dishById.get(editing.dish_id) : undefined}
          fits={coverLimit(editing.cook_date, sortedDays)}
          onClose={() => setEditingId(null)}
        />
      )}

      {cooking && cookingDish?.recipe && (
        <CookMode
          title={cookingDish.name}
          // As on the dish's page: the amounts of this cook, all its days included.
          ingredients={cookIngredients(cookingDish, cooking)}
          steps={cookingDish.recipe.steps}
          tips={cookingDish.recipe.tips}
          onClose={() => setCookingId(null)}
          onFinish={() => void finishCooking(cooking, toast)}
        />
      )}

      {/* The swap arrows, on a cook day and a leftovers day alike, ask how to
          choose the dish: spin, or pick straight from the library. */}
      {chooserDate && (
        <Sheet title={`מה מבשלים ב${dayName(chooserDate)}?`} onClose={() => setChooserDate(null)}>
          <div className="stack">
            <button
              className="btn btn--primary btn--block"
              onClick={() => {
                setChooserDate(null)
                onGoToRoulette(chooserDate)
              }}
            >
              <Icon name="wheel" size={18} />
              סובב רולטה
            </button>
            <button
              className="btn btn--ghost btn--block"
              onClick={() => {
                setPickedInChooser(true)
                setPickingDate(chooserDate)
                setChooserDate(null)
              }}
            >
              <Icon name="list" size={18} />
              בחר מנה מהמאגר
            </button>
          </div>
        </Sheet>
      )}

      {pickingDate && (
        <PickDishSheet
          householdId={householdId}
          plan={plan}
          days={sortedDays}
          date={pickingDate}
          logging={pickingDate < today}
          settings={settings}
          onClose={() => {
            setPickingDate(null)
            setPickedInChooser(false)
          }}
          onBack={
            pickedInChooser
              ? () => {
                  setChooserDate(pickingDate)
                  setPickingDate(null)
                  setPickedInChooser(false)
                }
              : undefined
          }
          onAssigned={(name, undo) =>
            toast(
              pickingDate < today
                ? `${name} נרשם ב${dayName(pickingDate)} כמנה שבושלה`
                : `${name} שובץ ל${dayName(pickingDate)}`,
              { label: 'בטל', onAction: undo },
            )
          }
        />
      )}
    </div>
  )
}


interface ShownPicture extends CookPicture {
  name: string
  ingredients: string[]
}

/** Whether a card shows a picture, or a plate that's about to be there, and so no icon. */
const hasPhoto = (pic: CookPicture | null) => !!(pic?.imageUrl || pic?.backdrop)

function CardPhoto({ pic, name = '', className }: { pic: CookPicture; name?: string; className?: string }) {
  return pic.backdrop ? (
    <PlatePicture className={className} imageUrl={pic.imageUrl} backdrop={pic.backdrop} name={name} />
  ) : (
    <img className={className} src={pic.imageUrl!} alt={name} decoding="async" />
  )
}

/** A day's dish on its tab in the desktop's week row: just its photo, since the
 *  name is beside the big one below. With no dish, the same icon as the big
 *  card's: no plus on a day that has passed. */
function DayTile({
  role,
  past,
  pic,
}: {
  role: DaySlot['role']
  past: boolean
  pic: CookPicture | null
}) {
  return (
    <span className="day-strip__pic">
      {pic && hasPhoto(pic) ? (
        <CardPhoto pic={pic} />
      ) : (
        <Icon name={pic ? 'dish' : role === 'none' ? 'bedtime' : past ? 'calendar' : 'add'} size={24} />
      )}
    </span>
  )
}

/** FR-4.1 — the three-question wizard. */
const PREP_OPTIONS: { label: string; value: number | null }[] = [
  { label: 'עד 20', value: 20 },
  { label: 'עד 40', value: 40 },
  { label: 'ללא הגבלה', value: null },
]

interface WizardDay {
  date: string
  /** Why the wizard leaves this day alone; null when it's free to plan. */
  taken: 'לא מבשלים' | 'כבר בושל' | 'בישול נעול' | 'שאריות' | null
}

function PlanningWizard({
  initial,
  weekDays,
  onClose,
  onRun,
}: {
  initial: PlanningParams
  weekDays: WizardDay[]
  onClose: () => void
  onRun: (p: PlanningParams) => Promise<void>
}) {
  // A day marked "not cooking" or holding a locked session isn't the
  // wizard's to plan (EC-15, FR-4.3), so it can't be picked. Neither is one
  // that's already fed. Days gone by aren't in the list at all.
  const pickable = weekDays.filter((d) => !d.taken).map((d) => d.date)

  // Start from this week's last choice; a week never planned this way gets
  // the old count spread evenly, each with the old single time limit.
  const [chosen, setChosen] = useState<Map<string, number | null>>(() => {
    const previous = (initial.cook_days ?? []).filter((c) => pickable.includes(c.date))
    if (previous.length > 0) return new Map(previous.map((c) => [c.date, c.max_prep_time]))
    const spread = spreadEvenly(pickable, Math.min(initial.cook_days_count, pickable.length))
    return new Map(spread.map((date) => [date, initial.max_prep_time]))
  })
  const [leftovers, setLeftovers] = useState(initial.include_leftovers)
  const [busy, setBusy] = useState(false)

  // Quick mode: just how many times and how long — the planner spreads the days.
  // EC-15 — never offer more cook days than there are free days.
  // Cooks still ahead that stay (locked, or made today) count toward the number asked for.
  const maxCookDays = weekDays.filter((d) => !d.taken || d.taken === 'בישול נעול' || d.taken === 'כבר בושל').length
  const countOptions = maxCookDays < 2 ? [1] : [2, 3, 4, 5].filter((n) => n <= maxCookDays)
  // Always one of the options: days picked by hand can leave a 1 or a 6 behind,
  // which no chip showed as chosen.
  const [count, setCount] = useState(
    Math.max(countOptions[0], Math.min(initial.cook_days_count, countOptions[countOptions.length - 1])),
  )
  const [maxPrep, setMaxPrep] = useState<number | null>(initial.max_prep_time)

  const run = (params: PlanningParams) => {
    setBusy(true)
    void onRun(params).finally(() => setBusy(false))
  }

  const toggle = (date: string) =>
    setChosen((prev) => {
      const next = new Map(prev)
      if (next.has(date)) next.delete(date)
      else next.set(date, initial.max_prep_time)
      return next
    })
  const setPrep = (date: string, value: number | null) =>
    setChosen((prev) => new Map(prev).set(date, value))

  return (
    <Sheet title="תכנן לי את השבוע" onClose={onClose}>
      <div className="field">
        <div className="row row--between">
          <span className="label">לשלב שאריות?</span>
          <Switch checked={leftovers} onChange={setLeftovers} label="לשלב שאריות" />
        </div>
        <span className="field__hint">
          {leftovers
            ? 'כל בישול יכסה גם את הימים שאחריו, עד הבישול הבא.'
            : 'כל בישול מכסה יום אחד. ימים בלי בישול יישארו ריקים.'}
        </span>
      </div>

      <div className="field">
        <span className="label">כמה פעמים לבשל השבוע?</span>
        <div className="chips">
          {countOptions.map((n) => (
            <button key={n} className="chip" aria-pressed={count === n} onClick={() => setCount(n)}>
              {n}
            </button>
          ))}
        </div>
        {maxCookDays < 5 && <span className="field__hint">{maxCookDays === 1 ? 'נשאר יום אחד לבשל בו השבוע.' : `יש ${maxCookDays} ימים לבשל בהם השבוע.`}</span>}
      </div>

      <div className="field">
        <span className="label">זמן הכנה מקסימלי</span>
        <div className="chips">
          {PREP_OPTIONS.map((o) => (
            <button
              key={o.label}
              className="chip"
              aria-pressed={maxPrep === o.value}
              onClick={() => setMaxPrep(o.value)}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>

      <button
        className="btn btn--primary btn--block"
        disabled={busy}
        onClick={() =>
          run({ cook_days_count: count, include_leftovers: leftovers, max_prep_time: maxPrep, cook_days: null })
        }
      >
        {busy ? 'מתכנן…' : 'תכנן'}
      </button>

      <div className="label" style={{ textAlign: 'center', margin: '18px 0 4px' }}>
        או לבחור ימים בעצמך
      </div>

      <div className="field">
        <span className="label">באילו ימים מבשלים, וכמה זמן יש?</span>
        <div className="stack" style={{ gap: 8, marginTop: 6 }}>
          {weekDays.map((d) => {
            const on = chosen.has(d.date)
            const disabled = !!d.taken
            return (
              <div
                key={d.date}
                className="card card--flat"
                style={{ padding: '8px 10px', opacity: disabled ? 0.55 : 1 }}
              >
                <div className="row row--between" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="chip"
                    aria-pressed={on}
                    disabled={disabled}
                    onClick={() => toggle(d.date)}
                  >
                    {dayName(d.date)} {dayOfMonth(d.date)}
                  </button>
                  {disabled ? (
                    <span className="field__hint">{d.taken}</span>
                  ) : on ? (
                    <div className="chips" style={{ margin: 0 }}>
                      {PREP_OPTIONS.map((o) => (
                        <button
                          key={o.label}
                          type="button"
                          className="chip"
                          aria-pressed={chosen.get(d.date) === o.value}
                          onClick={() => setPrep(d.date, o.value)}
                        >
                          {o.label}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      <button
        className="btn btn--primary btn--block"
        disabled={busy || chosen.size === 0}
        onClick={() => {
          const cookDays: CookDayChoice[] = [...chosen]
            .map(([date, max_prep_time]) => ({ date, max_prep_time }))
            .sort((a, b) => a.date.localeCompare(b.date))
          run({
            cook_days_count: cookDays.length,
            include_leftovers: leftovers,
            max_prep_time: maxPrep,
            cook_days: cookDays,
          })
        }}
      >
        {busy ? 'מתכנן…' : chosen.size === 0 ? 'בחר לפחות יום אחד' : chosen.size === 1 ? 'תכנן בישול אחד' : `תכנן ${chosen.size} בישולים`}
      </button>
    </Sheet>
  )
}

/**
 * "סיימתי" in cooking mode says the meal was made, so it's marked without asking
 * again. Not one planned for a later day: the history would get a date that
 * hasn't come yet.
 */
async function finishCooking(session: CookSession, toast: ReturnType<typeof useApp>['toast']) {
  if (session.is_cooked) return
  if (session.cook_date > toISODate(new Date())) {
    toast(`הבישול הזה מתוכנן ל${dayName(session.cook_date)}, אז לא סימנתי אותו כבושל`)
    return
  }
  const before = await snapshotWeek(session.week_plan_id)
  await markCooked(session.household_id, session, true)
  const undo = await undoSince(before)
  toast('הבישול סומן כבושל', { label: 'בטל', onAction: () => void undo() })
}

function SessionSheet({
  session,
  title,
  picture,
  dish,
  fits,
  onClose,
}: {
  session: CookSession
  title: string
  picture: ShownPicture | null
  /** The library dish, for a dish session — undefined for a roulette combo. */
  dish: Dish | undefined
  /** How many days it can cover before the week ends (coverLimit). */
  fits: number
  onClose: () => void
}) {
  const { settings, toast } = useApp()
  const [note, setNote] = useState(session.note ?? '')
  const [recipeBusy, setRecipeBusy] = useState(false)
  const [linkOpen, setLinkOpen] = useState(false)

  /** Writes (or rewrites) the dish's recipe and saves it onto the library dish. */
  const onGenerateRecipe = async () => {
    if (!dish) return
    setRecipeBusy(true)
    try {
      const recipe = await generateDishRecipe(dish)
      if (!recipe) {
        toast('לא הצלחתי לכתוב מתכון. אפשר לנסות שוב.')
        return
      }
      // Re-read so an edit made on another screen meanwhile isn't overwritten.
      const current = await db.dishes.get(dish.id)
      if (current) await save('dishes', { ...current, ...writtenRecipe(current, recipe) })
      if (current) await refreshListsFor(dish.id, dish.household_id, settings)
    } finally {
      setRecipeBusy(false)
    }
  }

  /**
   * Puts a recipe read from a link on the library dish, in place of what was
   * there. This cook takes the recipe's time too: the card and the reminder go
   * by the cook's own.
   */
  const onLinkRead = async (found: LinkedRecipe) => {
    setLinkOpen(false)
    const old = dish && (await db.dishes.get(dish.id))
    if (!old) return
    const put = async (change: Partial<Dish>, minutes: number) => {
      const current = await db.dishes.get(old.id)
      if (!current) return
      await save('dishes', { ...current, ...change })
      await applyPrepTime(old.id, old.household_id)
      const cook = await db.cookSessions.get(session.id)
      if (cook && !cook.deleted_at) await save('cook_sessions', { ...cook, estimated_minutes: minutes })
      await refreshListsFor(old.id, old.household_id, settings)
    }
    const { recipe, ingredients, base_servings, prep_time_minutes } = old
    const minutesBefore = session.estimated_minutes
    await put(linkedRecipe(found, old.max_cover_days), found.prep_time_minutes ?? minutesBefore)
    toast('המתכון מהקישור נכנס למנה', {
      label: 'בטל',
      onAction: () =>
        void put({ recipe: recipe ?? null, ingredients, base_servings, prep_time_minutes }, minutesBefore),
    })
  }

  const diners = sessionDiners(session, settings)
  const amountsFor = dish?.fixed_servings
    ? counted(dish.fixed_servings, 'מנה אחת', 'מנות')
    : `${counted(diners, 'סועד אחד', 'סועדים')}, ${counted(session.covers_days, 'יום אחד', 'ימים')}`

  const onDelete = async () => {
    const before = await snapshotWeek(session.week_plan_id)
    await deleteSession(session, settings)
    const undo = await undoSince(before)
    onClose()
    toast('הבישול נמחק', { label: 'בטל', onAction: () => void undo() })
  }

  const recipeButtons = dish && (
    <>
      <div className="photo-actions" style={{ margin: '10px 0' }}>
        <button
          type="button"
          className="btn btn--ghost"
          disabled={recipeBusy}
          onClick={() => void onGenerateRecipe()}
        >
          {recipeBusy ? 'כותב ובודק מתכון…' : dish.recipe ? 'מתכון חדש (AI) 🔄' : 'יצירת מתכון (AI) 📖'}
        </button>
        <button
          type="button"
          className="btn btn--ghost"
          aria-expanded={linkOpen}
          disabled={recipeBusy}
          onClick={() => setLinkOpen(!linkOpen)}
        >
          מתכון מקישור 🔗
        </button>
      </div>
      {linkOpen && <RecipeLink onRead={(found) => void onLinkRead(found)} />}
    </>
  )

  return (
    <Sheet title={title || 'בישול'} onClose={onClose}>
      {/* The same text sizes as on the dish's own page in the library. */}
      <div className="dish-settings">
      {/* The picture is the first thing shown — same treatment as the dish's
          own screen in the library, just here too instead of a name-only sheet. */}
      {picture && (
        <div style={{ marginBottom: 12 }}>
          <DishPicture
            className="dish-shot"
            name={picture.name}
            ingredients={picture.ingredients}
            imageUrl={picture.imageUrl}
            backdrop={picture.backdrop}
          />
        </div>
      )}

      {/* On the day you cook, the recipe is what you open this for. */}
      {dish?.recipe && dish.recipe.steps.length > 0 ? (
        <div className="field">
          {/* The amounts for this cook, the same ones cooking mode and the
              shopping list use, not the ones the recipe was written for. */}
          <span className="label">מצרכים · ל{/^\d/.test(amountsFor) ? '־' : ''}{amountsFor}</span>
          <div className="card" style={{ margin: '6px 0 14px' }}>
            {cookIngredients(dish, session).map((ing, i) => (
              <div
                key={`${ing.name}-${i}`}
                className="row row--between"
                style={{ gap: 12, padding: '6px 0', borderTop: i === 0 ? 'none' : '1px solid var(--line)' }}
              >
                <span>{ing.name}</span>
                {ing.amount && (
                  <span className="muted" style={{ textAlign: 'end' }}>
                    {ing.amount}
                  </span>
                )}
              </div>
            ))}
          </div>

          <FoldCard title="אופן ההכנה" count={dish.recipe.steps.length}>
            <RecipeSteps
              recipe={dish.recipe}
              cook={{ title: dish.name, ingredients: cookIngredients(dish, session) }}
              onFinish={() => void finishCooking(session, toast)}
            />
          </FoldCard>
          {recipeButtons}
        </div>
      ) : dish ? (
        <div className="field">
          <span className="field__hint">אין עדיין מתכון למנה הזו.</span>
          {recipeButtons}
        </div>
      ) : null}

      {/* "Guests on Friday": the people are this cook's alone, for more or fewer.
          A dish with a fixed amount is always made whole, so there it's only
          the days. The days are counted here, not picked from chips as when
          assigning: chips don't fit in half the width. */}
      <div className="field">
        <div className="step-pair">
          <div>
            <span className="label">כמה ימים זה מכסה?</span>
            <CoverDaysStepper value={session.covers_days} max={fits} onChange={(n) => void setCoversDays(session, n, settings)} />
          </div>
          {!dish?.fixed_servings && (
            <div>
              <span className="label">כמה אנשים אוכלים?</span>
              <Stepper
                value={diners}
                min={1}
                max={30}
                onStep={(by) => void stepSessionDiners(session.id, by, settings)}
                label="מספר סועדים"
                lessLabel="סועד אחד פחות"
                moreLabel="סועד אחד יותר"
              />
            </div>
          )}
        </div>
        {fits < MAX_COVER_DAYS && session.covers_days >= fits && (
          <span className="field__hint">{coverLimitHint(fits)}</span>
        )}

        {!dish?.fixed_servings && (
          <span className="field__hint">
            רק לבישול הזה. {session.is_cooked ? 'הכמויות במתכון מתעדכנות.' : 'הכמויות במתכון וברשימת הקניות מתעדכנות.'}
          </span>
        )}
      </div>

      <div className="field">
        <span className="label">הערה</span>
        <input
          className="field__input"
          value={note}
          maxLength={120}
          placeholder="להוציא מהמקפיא בבוקר"
          onChange={(e) => setNote(e.target.value)}
          onBlur={() => void save('cook_sessions', { ...session, note: note.trim() || null })}
        />
      </div>

      <div className="stack">
        <button
          className="btn btn--danger btn--block"
          onClick={() => void onDelete()}
        >
          מחיקת הבישול
        </button>
      </div>
      </div>
    </Sheet>
  )
}
