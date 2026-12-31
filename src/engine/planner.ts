/**
 * The weekly planning engine — section 7 of the spec.
 *
 * Deliberately a pure function: it takes the library, the cook history, the
 * wizard parameters and a seed, and returns a plan. No Dexie, no network, no
 * clock. Same inputs + same seed => same plan, which is what the tests rely on.
 */
import type { CookHistory, Dish, HouseholdSettings, PlanningParams, TimeFilter } from '../types'
import { addDays, daysBetween } from './dates'
import { makeRng } from './rng'
import { leastRepetitive } from './variety'
import { pickFavored } from './favorites'
import { counted } from './words'

export interface LockedSession {
  cook_date: string
  covers_days: number
  dish_id: string | null
}

export interface PlannerInput {
  /** The 7 dates of the week, in order. */
  dates: string[]
  /** Days the user marked "not cooking" (role = none). */
  excludedDates: string[]
  lockedSessions: LockedSession[]
  /**
   * Days that can't get a new cook but aren't "not cooking" either: the part
   * of the week already behind us, and days fed by something already cooked.
   * Sessions on past days are passed in lockedSessions, and stay.
   */
  reservedDates?: string[]
  /** The first day still ahead, when the week has already started. */
  planFrom?: string
  dishes: Dish[]
  history: CookHistory[]
  params: PlanningParams
  settings: HouseholdSettings
  /** Reference date for cooldown maths — normally the week start. */
  today: string
  seed: number
  /**
   * Every dish this week's wizard has ever proposed, across every re-roll —
   * not just the plan this run is about to replace. CookHistory only grows
   * when a session is actually marked cooked, so pressing "תכנן לי את
   * השבוע" again and again to re-roll a plan nobody has cooked yet would
   * otherwise have no memory of what it already showed beyond the single
   * most recent generation, letting the third or fourth re-roll bring back a
   * dish from the first or second. These are treated the same as this-week's
   * picks (a hard exclusion, not just a cooldown) for exactly that reason.
   */
  previousSessionDishIds?: string[]
  /**
   * A shortlist (typically from the AI-assisted wizard) to draw from first
   * when a session's normal "fresh" pool has more than one option — pure
   * preference, never a constraint. Every cooldown/cycle/repeat fallback
   * below still runs exactly as it would with no preference at all the
   * moment this list is empty, missing, or exhausted, so a bad or absent
   * suggestion can never leave a day uncovered or break a rule the plain
   * algorithm wouldn't already break on its own.
   */
  preferredDishIds?: string[]
}

export interface DraftSession {
  cook_date: string
  dish_id: string
  covers_days: number
  estimated_minutes: number
  is_locked: boolean
}

export type NoticeCode =
  | 'cooldown_relaxed'
  | 'cycle_restarted'
  | 'repeated_dish'
  | 'coverage_reduced'
  | 'truncated_at_week_end'
  | 'uncovered_days'
  | 'all_locked'
  | 'empty_pool'

export interface Notice {
  code: NoticeCode
  message: string
}

export interface DayAssignment {
  date: string
  role: 'cook' | 'leftovers' | 'none' | 'empty'
  /** Index into PlanResult.sessions, or null. */
  sessionIndex: number | null
}

export interface PlanResult {
  sessions: DraftSession[]
  days: DayAssignment[]
  notices: Notice[]
}

/** Most recent cook date per entity id. */
export function lastCookedMap(history: CookHistory[]): Map<string, string> {
  const map = new Map<string, string>()
  for (const h of history) {
    const prev = map.get(h.entity_id)
    if (!prev || h.cooked_on > prev) map.set(h.entity_id, h.cooked_on)
  }
  return map
}

export function passesTimeFilter(prepMinutes: number, filter: TimeFilter): boolean {
  if (filter.max !== null && prepMinutes > filter.max) return false
  // "מעל 40 דק'" is exclusive, so a 40-minute item belongs to "עד 40" only.
  if (filter.min !== null && prepMinutes <= filter.min) return false
  return true
}

/** Active, not excluded, within the time filter. Spec step 4a. */
export function eligibleDishes(dishes: Dish[], maxPrepTime: number | null): Dish[] {
  return dishes.filter(
    (d) =>
      !d.deleted_at &&
      d.is_active &&
      !d.is_excluded &&
      passesTimeFilter(d.prep_time_minutes, { max: maxPrepTime, min: null }),
  )
}

function isInCooldown(
  dish: Dish,
  lastCooked: Map<string, string>,
  today: string,
  cooldownDays: number,
): boolean {
  const last = lastCooked.get(dish.id)
  if (!last) return false
  return daysBetween(last, today) < cooldownDays
}

/**
 * `dish_cooldown_days` alone lets a dish return after N days even if the
 * library is large enough to offer something that hasn't been touched yet —
 * on request, no dish should repeat until every other eligible dish has had
 * a turn. This is that guarantee, layered on top of the day-based cooldown
 * rather than replacing it, derived purely from lastCooked timestamps so it
 * needs no extra state and self-adjusts as the library grows or shrinks.
 *
 * A dish is "resting" until at least (pool.length - 1) *other* dishes have
 * been cooked more recently than it — i.e. until the rest of the library has
 * completed a full lap since its own last turn. Once every dish clears that
 * bar together, planWeek's cooldownOnly/relaxable fallbacks are what
 * naturally start the next lap, picking up with whichever dish has gone
 * longest without a turn.
 */
function isRestingInCycle(dish: Dish, pool: Dish[], lastCooked: Map<string, string>): boolean {
  const last = lastCooked.get(dish.id)
  if (!last) return false // never cooked — always available
  const overtakenBy = pool.filter((d) => {
    if (d.id === dish.id) return false
    const other = lastCooked.get(d.id)
    return !!other && other > last
  }).length
  return overtakenBy < pool.length - 1
}

/** The spec's ceiling on how many days one cook covers (see CookSession.covers_days). */
const MAX_COVER_DAYS = 4

export function planWeek(input: PlannerInput): PlanResult {
  const { dates, excludedDates, lockedSessions, dishes, history, params, settings } = input
  const rng = makeRng(input.seed)
  const notices: Notice[] = []
  const pushNotice = (code: NoticeCode, message: string) => {
    if (!notices.some((n) => n.code === code)) notices.push({ code, message })
  }

  const excluded = new Set(excludedDates)
  const reserved = new Set(input.reservedDates ?? [])
  const planFrom = input.planFrom ?? ''
  const availableDates = dates.filter((d) => !excluded.has(d) && !reserved.has(d) && d >= planFrom)
  const lockedDates = new Set(lockedSessions.map((s) => s.cook_date))

  // The user picked the exact days (and a time budget for each) — cook on
  // those, skipping any that are "not cooking" or already hold a locked session.
  const chosenDays = params.cook_days?.length
    ? params.cook_days
        .filter((c) => availableDates.includes(c.date) && !lockedDates.has(c.date))
        .sort((a, b) => a.date.localeCompare(b.date))
    : null

  // Step 2 — locked sessions count against the requested quota (FR-4.3).
  // Ones on days gone by don't: mid-week, the question is about what's left.
  const lockedCount = lockedSessions.filter((s) => s.cook_date >= planFrom).length
  const requested = chosenDays
    ? chosenDays.length + lockedCount
    : Math.min(params.cook_days_count, availableDates.length)
  if (!chosenDays && params.cook_days_count > availableDates.length) {
    // EC-15
    pushNotice(
      'coverage_reduced',
      availableDates.length === 1
        ? 'יש רק יום פנוי אחד השבוע, אז תכננתי בישול אחד.'
        : `יש רק ${availableDates.length} ימים פנויים השבוע, אז תכננתי ${availableDates.length} בישולים.`,
    )
  }
  const sessionsNeeded = Math.max(0, requested - lockedCount)

  if (lockedCount > 0 && sessionsNeeded === 0) {
    // EC-5
    pushNotice('all_locked', 'הבישולים שביקשת כבר נעולים או בושלו. בחר יותר בישולים, או פתח נעילה.')
  }

  // Step 3 — how many days each cook should stretch to.
  const targetCover = params.include_leftovers
    ? Math.max(1, Math.ceil(availableDates.length / Math.max(1, requested)))
    : 1

  // ---- Step 4: choose a dish per session -------------------------------------
  const lastCooked = lastCookedMap(history)

  // Hard rule FR-5.5: a dish already placed this week is out, locked ones
  // included — and so is the plan this run is replacing, so a re-roll never
  // repeats what it just proposed (see previousSessionDishIds above).
  const usedThisWeek = new Set<string>([
    ...lockedSessions.map((s) => s.dish_id).filter((id): id is string => !!id),
    ...(input.previousSessionDishIds ?? []),
  ])
  const preferred = input.preferredDishIds?.length ? new Set(input.preferredDishIds) : null

  // What the week already holds — locked sessions first, then each pick as
  // it's made — so every later pick can steer away from dishes too much like
  // them (see engine/variety.ts). Within each tier below this only narrows
  // the choice; it never empties a tier that had options.
  const weekDishes: Dish[] = lockedSessions
    .map((s) => dishes.find((d) => d.id === s.dish_id))
    .filter((d): d is Dish => !!d)

  const pickOne = (pool0: Dish[], targetCover: number): { dish: Dish; covers: number } | null => {
    let cover = targetCover
    while (cover >= 1) {
      const eligibleBase = (d: Dish) => !usedThisWeek.has(d.id) && (cover === 1 || d.max_cover_days >= cover)

      const fresh = pool0.filter(
        (d) =>
          eligibleBase(d) &&
          !isInCooldown(d, lastCooked, input.today, settings.dish_cooldown_days) &&
          !isRestingInCycle(d, pool0, lastCooked),
      )
      // Least like the rest of the week first, then the AI's shortlist within
      // that when it overlaps — falls straight through the moment it doesn't.
      const variedFresh = leastRepetitive(fresh, weekDishes)
      const freshPreferred = preferred ? variedFresh.filter((d) => preferred.has(d.id)) : []
      const freshChoice = freshPreferred.length > 0 ? freshPreferred : variedFresh
      if (freshChoice.length > 0) {
        const dish = pickFavored(freshChoice, rng)
        return { dish, covers: Math.min(cover, Math.max(1, dish.max_cover_days)) }
      }

      // The day-based cooldown alone still has options — it's specifically the
      // *cycle* that's empty, meaning every remaining dish has already had its
      // turn this lap. That's a full, healthy rotation completing, not a
      // shortage, so it gets its own notice rather than "library too small."
      const cooldownOnly = pool0
        .filter(
          (d) => eligibleBase(d) && !isInCooldown(d, lastCooked, input.today, settings.dish_cooldown_days),
        )
        .sort((a, b) => (lastCooked.get(a.id) ?? '').localeCompare(lastCooked.get(b.id) ?? ''))
      if (cooldownOnly.length > 0) {
        pushNotice('cycle_restarted', 'עברתי על כל המנות במאגר — מתחיל סבב חדש.')
        const dish = leastRepetitive(cooldownOnly, weekDishes)[0]
        return { dish, covers: Math.min(cover, Math.max(1, dish.max_cover_days)) }
      }

      // Step 4e — relax the cooldown too, oldest first (FR-5.3). Excluded dishes
      // are never re-admitted here: exclusion is a decision, not a stock limit
      // (FR-5.4). This is the true small-library case: even ignoring the cycle
      // entirely, the day-based cooldown alone has nothing left to offer.
      const relaxable = pool0
        .filter((d) => eligibleBase(d))
        .sort((a, b) => (lastCooked.get(a.id) ?? '').localeCompare(lastCooked.get(b.id) ?? ''))
      if (relaxable.length > 0) {
        pushNotice('cooldown_relaxed', 'חזרתי על מנה שבושלה לאחרונה — המאגר קטן מדי לשבוע שלם.')
        const dish = leastRepetitive(relaxable, weekDishes)[0]
        return { dish, covers: Math.min(cover, Math.max(1, dish.max_cover_days)) }
      }

      cover -= 1
      if (cover >= 1 && targetCover > 1) {
        // EC-16
        pushNotice(
          'coverage_reduced',
          'אין מספיק מנות שמספיקות לכמה ימים, אז כל בישול מכסה פחות ימים.',
        )
      }
    }

    // Last resort before leaving a day unfed: repeat a dish already in the week.
    // FR-5.5 calls the no-repeat rule hard; FR-5.3's acceptance criterion expects a
    // repeat when the library is genuinely too small. We honour the hard rule as long
    // as any alternative exists, and only break it to avoid an empty session.
    if (pool0.length > 0) {
      pushNotice('repeated_dish', 'המאגר קטן מדי לשבוע שלם, אז מנה אחת חוזרת פעמיים.')
      return { dish: rng.pick(leastRepetitive(pool0, weekDishes)), covers: 1 }
    }

    // EC-1 / EC-4
    pushNotice('empty_pool', 'אין מנות זמינות שעונות על הסינון. נסה לנקות סינון או להוסיף מנה.')
    return null
  }

  const chosen: { dish: Dish; covers: number }[] = []
  let cookDates: string[]
  if (chosenDays) {
    // Each chosen day draws from the dishes that fit its own time budget, and
    // with leftovers stretches until the next cook day (layOutDays trims it).
    const allCookDates = [...chosenDays.map((c) => c.date), ...lockedDates].sort()
    cookDates = []
    for (const day of chosenDays) {
      const next = allCookDates.find((d) => d > day.date)
      const gap = availableDates.filter((d) => d >= day.date && (!next || d < next)).length
      const cover = params.include_leftovers ? Math.max(1, Math.min(MAX_COVER_DAYS, gap)) : 1
      const picked = pickOne(eligibleDishes(dishes, day.max_prep_time), cover)
      if (!picked) continue
      chosen.push(picked)
      cookDates.push(day.date)
      usedThisWeek.add(picked.dish.id)
      weekDishes.push(picked.dish)
    }
  } else {
    const pool = eligibleDishes(dishes, params.max_prep_time)
    for (let i = 0; i < sessionsNeeded; i++) {
      const picked = pickOne(pool, targetCover)
      if (!picked) break
      chosen.push(picked)
      usedThisWeek.add(picked.dish.id)
      weekDishes.push(picked.dish)
    }

    // ---- Step 5: spread the cook days evenly ----------------------------------
    const freeDates = availableDates.filter((d) => !lockedDates.has(d))
    cookDates = spreadEvenly(freeDates, chosen.length)
  }

  // The planner picked these lengths itself, so a last cook that would run past
  // Saturday is simply planned shorter. Only a length the user set (a locked
  // cook) is worth a notice when the week cuts it (EC-14).
  const lastDate = dates[dates.length - 1]
  chosen.forEach((c, i) => {
    const room = dates.filter((d) => d >= cookDates[i] && d <= lastDate && !excluded.has(d)).length
    c.covers = Math.max(1, Math.min(c.covers, room))
  })

  const sessions: DraftSession[] = lockedSessions.map((s) => ({
    cook_date: s.cook_date,
    dish_id: s.dish_id ?? '',
    covers_days: s.covers_days,
    estimated_minutes: dishes.find((d) => d.id === s.dish_id)?.prep_time_minutes ?? 0,
    is_locked: true,
  }))
  chosen.forEach((c, i) => {
    sessions.push({
      cook_date: cookDates[i],
      dish_id: c.dish.id,
      covers_days: c.covers,
      estimated_minutes: c.dish.prep_time_minutes,
      is_locked: false,
    })
  })
  sessions.sort((a, b) => a.cook_date.localeCompare(b.cook_date))

  // ---- Steps 6-7: lay the sessions out over the days --------------------------
  const days = layOutDays(dates, excluded, sessions, pushNotice)

  const uncovered = days.filter((d) => d.role === 'empty' && d.date >= planFrom).length
  if (uncovered > 0) {
    // FR-4.5
    pushNotice(
      'uncovered_days',
      params.include_leftovers
        ? `${counted(uncovered, 'יום אחד נשאר', 'ימים נשארו')} בלי כיסוי. אפשר להוסיף בישול או להאריך שאריות.`
        : `${counted(uncovered, 'יום אחד נשאר ריק', 'ימים נשארו ריקים')} כי ביקשת בלי שאריות.`,
    )
  }

  return { sessions, days, notices }
}

/** Place `count` picks across `slots` at as-even intervals as possible. */
export function spreadEvenly(slots: string[], count: number): string[] {
  if (count <= 0 || slots.length === 0) return []
  if (count >= slots.length) return slots.slice(0, count)
  const seen = new Set<string>()
  let cursor = 0
  const out: string[] = []
  for (let i = 0; i < count; i++) {
    const idx = Math.min(Math.round((i * slots.length) / count), slots.length - 1)
    let pick = slots[idx]
    // Guard against two picks landing on the same slot after rounding.
    while (seen.has(pick)) pick = slots[cursor++ % slots.length]
    seen.add(pick)
    out.push(pick)
  }
  return out
}

function layOutDays(
  dates: string[],
  excluded: Set<string>,
  sessions: DraftSession[],
  pushNotice: (code: NoticeCode, message: string) => void,
): DayAssignment[] {
  const days: DayAssignment[] = dates.map((date) => ({
    date,
    role: excluded.has(date) ? 'none' : 'empty',
    sessionIndex: null,
  }))
  const byDate = new Map(days.map((d) => [d.date, d]))
  const cookDates = new Set(sessions.map((s) => s.cook_date))

  sessions.forEach((s, index) => {
    const cookDay = byDate.get(s.cook_date)
    if (!cookDay) return
    cookDay.role = 'cook'
    cookDay.sessionIndex = index

    // Leftovers land on the following days, skipping "not cooking" days and
    // stopping at the next cook day or at the end of the week (EC-14).
    let placed = 1
    let cursor = s.cook_date
    while (placed < s.covers_days) {
      cursor = addDays(cursor, 1)
      const day = byDate.get(cursor)
      if (!day) {
        pushNotice('truncated_at_week_end', 'בישול אחד נחתך בסוף השבוע — ימי הכיסוי קוצרו.')
        break
      }
      if (day.role === 'none') continue
      if (cookDates.has(cursor)) break
      day.role = 'leftovers'
      day.sessionIndex = index
      placed++
    }
    if (placed < s.covers_days) s.covers_days = placed
  })

  return days
}
