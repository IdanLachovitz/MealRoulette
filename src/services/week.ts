/**
 * Everything that turns a plan into stored rows. The decisions are made by the
 * pure engine; this module only persists them.
 */
import { db, getMeta, setMeta, TABLE_MAP } from '../db/db'
import { alive, newId, now, remove, save, saveInitial, saveMany } from '../db/repo'
import { stableId } from '../db/ids'
import { addDays, daysBetween, startOfWeek, toISODate, weekDates } from '../engine/dates'
import { coverLimit } from '../engine/coverage'
import { comboMinutes } from '../engine/roulette'
import { diversifyByCategory } from '../engine/dish-art'
import { eligibleDishes, planWeek } from '../engine/planner'
import type { PlanResult, PlannerInput } from '../engine/planner'
import { buildShoppingList, compareQuantities, currentKey } from '../engine/shopping'
import { seedFrom } from '../engine/rng'
import { buildWeekUnits, planLeftoverCookSwap, planLeftoverSwap, planWeekSwap } from '../engine/weekSwap'
import { pickWeekDishesWithAi } from '../sync/ai'
import type {
  Component,
  CookHistory,
  CookSession,
  DaySlot,
  Dish,
  HouseholdSettings,
  PlanningParams,
  ShoppingItem,
  Synced,
  WeekPlan,
} from '../types'
import { DEFAULT_SETTINGS } from '../types'
import type { SyncTable } from '../db/db'

function base(householdId: string) {
  return { id: newId(), household_id: householdId, updated_at: now(), deleted_at: null }
}

export function currentWeekStart(settings: HouseholdSettings): string {
  return startOfWeek(toISODate(new Date()), settings.week_starts_on)
}

/**
 * The one plan for a week. Copies made before plans had stable ids can still
 * exist. Which one counts goes by its id alone, never by what's in it: a rule
 * that looked at the cooking could change its mind after an edit, or answer
 * differently on the two phones.
 */
function canonicalPlan(householdId: string, weekStart: string, plans: WeekPlan[]): WeekPlan | undefined {
  const live = plans.filter((p) => !p.deleted_at && p.week_start_date === weekStart)
  const stable = stableId(householdId, 'week', weekStart)
  return live.find((p) => p.id === stable) ?? live.sort((x, y) => x.id.localeCompare(y.id))[0]
}

/** Folds every other copy of a week into the one that counts, so nothing planned is lost. */
async function mergeWeekCopies(householdId: string, weekStart: string): Promise<WeekPlan | undefined> {
  const plans = (await db.weekPlans.where('household_id').equals(householdId).toArray()).filter(
    (p) => p.week_start_date === weekStart,
  )
  const keep = canonicalPlan(householdId, weekStart, plans)
  if (!keep) return undefined
  // Copies already folded in are looked at again: the other phone may have
  // sent a cook for one after it was.
  for (const copy of plans.filter((p) => p.id !== keep.id)) {
    const sessions = alive(await db.cookSessions.where('week_plan_id').equals(copy.id).toArray())
    const items = alive(await db.shoppingItems.where('week_plan_id').equals(copy.id).toArray())
    if (sessions.length) await saveMany('cook_sessions', sessions.map((x) => ({ ...x, week_plan_id: keep.id })))
    if (items.length) await saveMany('shopping_items', items.map((x) => ({ ...x, week_plan_id: keep.id })))
    if (!copy.deleted_at) await remove('week_plans', copy)
    if (sessions.length) await keepOneCookPerDay(keep.id)
  }
  return keep
}

/**
 * Two phones can each put a dish on the same day before hearing from each
 * other. The week only ever shows one, while the shopping list bought for both.
 * What was really cooked stays, then a locked one, then the later choice.
 */
async function keepOneCookPerDay(planId: string): Promise<void> {
  const { sessions } = await loadWeek(planId)
  const ranked = [...sessions].sort(
    (x, y) =>
      Number(y.is_cooked) - Number(x.is_cooked) ||
      Number(y.is_locked) - Number(x.is_locked) ||
      Date.parse(y.updated_at) - Date.parse(x.updated_at) ||
      x.id.localeCompare(y.id),
  )
  const taken = new Set<string>()
  for (const session of ranked) {
    if (taken.has(session.cook_date)) await remove('cook_sessions', session)
    else taken.add(session.cook_date)
  }
}

/** Every day of the week has its row. A plan can arrive from the other phone before its empty days do. */
async function fillMissingDays(plan: WeekPlan): Promise<void> {
  const have = new Set((await loadWeek(plan.id)).days.map((d) => d.date))
  const missing = weekDates(plan.week_start_date).filter((date) => !have.has(date))
  if (missing.length) await saveInitial('day_slots', missing.map((date) => emptyDay(plan, date)))
}

function emptyDay(plan: WeekPlan, date: string): DaySlot {
  return {
    ...base(plan.household_id),
    id: stableId(plan.id, 'day', date),
    week_plan_id: plan.id,
    date,
    role: 'empty',
    cook_session_id: null,
  }
}

/**
 * Makes one week whole again: one cook a day, days that point at their cooks,
 * and a shopping list that covers all of them. The days and the list are worked
 * out from the cooks, but they sync as rows of their own, so when both phones
 * plan at once each sends a list that only knows its own half.
 */
async function repairWeek(plan: WeekPlan, settings: HouseholdSettings, derived = false): Promise<void> {
  await fillMissingDays(plan)
  await keepOneCookPerDay(plan.id)
  const { sessions, days } = await loadWeek(plan.id)
  await relayoutDays(plan.id, days, sessions)
  await trimCoverage(plan.id, settings)
  // A cook whose dish hasn't arrived yet would drop off the list, ticks and
  // all. The sync that brings the dish comes back here.
  const missing = await Promise.all(
    sessions.flatMap((s) => [
      s.dish_id ? db.dishes.get(s.dish_id) : true,
      ...[s.protein_id, s.carb_id, s.veg_id].map((id) => (id ? db.components.get(id) : true)),
    ]),
  )
  if (missing.every(Boolean)) await regenerateShoppingList(plan.household_id, plan, settings.default_diners, derived)
}

/** Runs after a sync brought in changes: repairs this week and the ones after it. */
export async function repairWeeks(householdId: string, today = toISODate(new Date())): Promise<void> {
  const settings = await settingsOf(householdId)
  const weeks = new Set(
    (await db.weekPlans.where('household_id').equals(householdId).toArray())
      .map((p) => p.week_start_date)
      .filter((start) => addDays(start, 6) >= today),
  )
  for (const weekStart of weeks) {
    const plan = await mergeWeekCopies(householdId, weekStart)
    if (plan) await repairWeek(plan, settings, true)
  }
}

async function settingsOf(householdId: string): Promise<HouseholdSettings> {
  return { ...DEFAULT_SETTINGS, ...((await db.households.get(householdId))?.settings ?? {}) }
}

/** Find or create the plan for a week, along with its seven day slots. */
export async function ensureWeekPlan(
  householdId: string,
  weekStart: string,
  settings: HouseholdSettings,
): Promise<WeekPlan> {
  const existing = await mergeWeekCopies(householdId, weekStart)
  if (existing) {
    // Only for a plan with a stable id, whose missing days get the ids the
    // other phone gave them. An older plan's days may simply still be on their
    // way, under ids of their own; repairWeek fills those once a sync is done.
    if (existing.id === stableId(householdId, 'week', weekStart)) await fillMissingDays(existing)
    return existing
  }

  const plan: WeekPlan = {
    ...base(householdId),
    id: stableId(householdId, 'week', weekStart),
    week_start_date: weekStart,
    planning_params: {
      cook_days_count: settings.default_cook_days_count,
      include_leftovers: true,
      max_prep_time: settings.max_prep_time_filter,
    },
    status: 'draft',
  }
  const slots = weekDates(weekStart).map((date) => emptyDay(plan, date))
  // Days first: a screen that finds the plan can count on its days being there.
  await saveInitial('day_slots', slots)
  await saveInitial('week_plans', [plan])

  // EC-10 — moving into a new week archives every earlier one, confirmed or not
  // (there's no separate confirm step any more — the shopping list builds itself).
  // Earlier than the real current week, that is: opening next week to plan it
  // doesn't make this week old.
  const current = currentWeekStart(settings)
  const stale = alive(await db.weekPlans.where('household_id').equals(householdId).toArray()).filter(
    (w) => w.status !== 'archived' && w.week_start_date < current && w.week_start_date < weekStart,
  )
  for (const old of stale) await save('week_plans', { ...old, status: 'archived' })

  return (await db.weekPlans.get(plan.id)) ?? plan
}

/** Every row of one week, deleted ones included, as it was at one moment. */
export interface WeekSnapshot {
  planId: string
  tables: { table: SyncTable; rows: Synced[] }[]
}

export async function snapshotWeek(planId: string): Promise<WeekSnapshot> {
  const plan = await db.weekPlans.get(planId)
  const dates = new Set(plan ? weekDates(plan.week_start_date) : [])
  const [sessions, days, items, history] = await Promise.all([
    db.cookSessions.where('week_plan_id').equals(planId).toArray(),
    db.daySlots.where('week_plan_id').equals(planId).toArray(),
    db.shoppingItems.where('week_plan_id').equals(planId).toArray(),
    plan ? db.cookHistory.where('household_id').equals(plan.household_id).toArray() : [],
  ])
  return {
    planId,
    tables: [
      { table: 'cook_sessions', rows: sessions },
      { table: 'day_slots', rows: days },
      { table: 'cook_history', rows: history.filter((h) => dates.has(h.cooked_on)) },
      { table: 'shopping_items', rows: items },
      { table: 'week_plans', rows: plan ? [plan] : [] },
    ],
  }
}

const sameVersion = (x: Synced | undefined, y: Synced | undefined) =>
  !!x && !!y && Date.parse(x.updated_at) === Date.parse(y.updated_at)

/**
 * Call right after a change to a week, with the snapshot from right before it:
 * resolves to the function that undoes exactly that change. Only rows the
 * change wrote go back, and only if nobody has touched them since, so a cook
 * the other phone added or marked while the button was showing stays as it is.
 * The lines that were ticked off as bought come back ticked.
 */
export async function undoSince(before: WeekSnapshot): Promise<() => Promise<void>> {
  const after = await snapshotWeek(before.planId)
  const changes = after.tables.map(({ table, rows }, i) => {
    const old = new Map(before.tables[i].rows.map((r) => [r.id, r]))
    return {
      table,
      rows: rows.filter((r) => !sameVersion(r, old.get(r.id))).map((r) => ({ was: old.get(r.id), became: r })),
    }
  })
  return async () => {
    for (const { table, rows } of changes) {
      const back: Synced[] = []
      for (const { was, became } of rows) {
        const current = (await TABLE_MAP[table]().get(became.id)) as Synced | undefined
        if (!sameVersion(current, became)) continue
        if (was) back.push(was)
        else if (!became.deleted_at) back.push({ ...became, deleted_at: now() })
      }
      if (back.length) await saveMany(table, back)
    }
    const plan = await db.weekPlans.get(before.planId)
    if (plan) await repairWeek(plan, await settingsOf(plan.household_id))
  }
}

/**
 * A week for the screen: its plan, days and cooks from one moment. Read apart,
 * new cooks met the days from before them for a frame or two, and a cook next to
 * a "free" day that wasn't free offered to make more of it.
 */
export function weekView(planId: string) {
  return db.transaction('r', db.weekPlans, db.cookSessions, db.daySlots, async () => {
    const plan = await db.weekPlans.get(planId)
    return plan && { plan, ...(await loadWeek(planId)) }
  })
}

export async function loadWeek(planId: string) {
  const [sessions, days] = await Promise.all([
    db.cookSessions.where('week_plan_id').equals(planId).toArray(),
    db.daySlots.where('week_plan_id').equals(planId).toArray(),
  ])
  return { sessions: alive(sessions), days: alive(days).sort((a, b) => a.date.localeCompare(b.date)) }
}

export interface WizardResult extends PlanResult {
  /** How many new cooks were planned. 0 means the week was left as it was. */
  made: number
  undo: () => Promise<void>
}

/** Run the wizard: build a plan with the engine, then write it. FR-4.2. */
export async function runPlanningWizard(
  householdId: string,
  plan: WeekPlan,
  params: PlanningParams,
  settings: HouseholdSettings,
  seed = seedFrom(`${plan.id}:${Date.now()}`),
  today = toISODate(new Date()),
): Promise<WizardResult> {
  let { sessions, days } = await loadWeek(plan.id)
  const dishes = alive(await db.dishes.where('household_id').equals(householdId).toArray())
  const history = alive(await db.cookHistory.where('household_id').equals(householdId).toArray())

  // What this run leaves alone: locked cooks, anything already cooked, and the
  // days behind us. Planning on a Wednesday used to put cooks on Sunday and
  // throw away the week's record of what had actually been made.
  const stays = (s: CookSession) => s.is_locked || s.is_cooked || s.cook_date < today
  let locked = sessions.filter(stays)
  // Re-running the wizard replaces every unlocked session below. remove() only
  // soft-deletes (sets deleted_at), so every dish this week's wizard has *ever*
  // proposed — not just the immediately-preceding generation — is still sitting
  // in this table; querying it unfiltered by alive() is what lets a third or
  // fourth re-roll in a row still avoid a dish shown two regenerates ago, not
  // only the one from the very last run (see PlannerInput.previousSessionDishIds).
  const everyProposedThisWeek = await db.cookSessions.where('week_plan_id').equals(plan.id).toArray()
  const previousSessionDishIds = [
    ...new Set(everyProposedThisWeek.map((s) => s.dish_id).filter((id): id is string => !!id)),
  ]

  // Ask AI for a varied shortlist to bias the picks toward — best-effort only.
  // planWeek's own cooldown/cycle/repeat logic still runs in full regardless
  // of whether this succeeds, so a slow or failed call never blocks the wizard
  // or risks leaving a day uncovered (see PlannerInput.preferredDishIds).
  const alreadyUsed = new Set([
    ...locked.map((s) => s.dish_id).filter((id): id is string => !!id),
    ...previousSessionDishIds,
  ])
  // With chosen days, the shortlist spans the most generous day's budget —
  // planWeek still holds each day to its own.
  const chosenDays = params.cook_days?.length ? params.cook_days : null
  const shortlistMaxPrep = chosenDays
    ? chosenDays.some((c) => c.max_prep_time === null)
      ? null
      : Math.max(...chosenDays.map((c) => c.max_prep_time as number))
    : params.max_prep_time
  const candidates = eligibleDishes(dishes, shortlistMaxPrep).filter((d) => !alreadyUsed.has(d.id))
  const recentNames = history
    .filter((h) => h.entity_type === 'dish')
    .sort((a, b) => b.cooked_on.localeCompare(a.cooked_on))
    .slice(0, 8)
    .map((h) => dishes.find((d) => d.id === h.entity_id)?.name)
    .filter((name): name is string => !!name)
  const aiShortlist = await pickWeekDishesWithAi(
    candidates.map((d) => ({ id: d.id, name: d.name, prep_time_minutes: d.prep_time_minutes })),
    chosenDays ? chosenDays.length : params.cook_days_count,
    recentNames,
  )
  // The model's own "be varied" instruction isn't a guarantee — this is:
  // never more than one dish per classifyDish category (soup, pasta, etc.)
  // makes it into the actual shortlist, regardless of how the names read.
  const preferredDishIds = aiShortlist
    ? diversifyByCategory(
        aiShortlist
          .map((id) => dishes.find((d) => d.id === id))
          .filter((d): d is Dish => !!d)
          .map((d) => ({ ...d, ingredients: d.ingredients.map((i) => i.name) })),
      ).map((d) => d.id)
    : null

  // The suggestion can take a while, and the week may have changed meanwhile
  // (here or on the other phone): plan around what's there now.
  ;({ sessions, days } = await loadWeek(plan.id))
  locked = sessions.filter(stays)
  const lockedIds = new Set(locked.map((s) => s.id))
  // Food that's already in the fridge gets eaten before anything new is cooked,
  // and a lock holds the days a dish feeds as well as the day it's made.
  const keptIds = new Set(sessions.filter((s) => s.is_cooked || s.is_locked).map((s) => s.id))
  const reservedDates = days
    .filter((d) => d.role === 'leftovers' && d.cook_session_id && keptIds.has(d.cook_session_id))
    .map((d) => d.date)

  const input: PlannerInput = {
    dates: weekDates(plan.week_start_date),
    excludedDates: days.filter((d) => d.role === 'none').map((d) => d.date),
    lockedSessions: locked.map((s) => ({
      cook_date: s.cook_date,
      covers_days: s.covers_days,
      dish_id: s.dish_id,
    })),
    reservedDates,
    planFrom: today,
    dishes,
    history,
    params,
    settings,
    today: plan.week_start_date,
    seed,
    previousSessionDishIds,
    preferredDishIds: preferredDishIds ?? undefined,
  }

  const result = planWeek(input)
  const made = result.sessions.filter((d) => !d.is_locked).length
  if (made === 0) {
    // Nothing fits (a time limit no dish meets, say). Going on would clear the
    // week and put nothing in its place, so it's left alone; the notices that
    // describe the plan that wasn't used go too.
    return {
      ...result,
      notices: result.notices.filter((n) => n.code === 'empty_pool' || n.code === 'all_locked'),
      made,
      undo: async () => {},
    }
  }
  const before = await snapshotWeek(plan.id)

  // Unlocked sessions are replaced wholesale; locked ones survive untouched.
  for (const s of sessions.filter((x) => !lockedIds.has(x.id))) await remove('cook_sessions', s)

  const lockedByDate = new Map(locked.map((s) => [s.cook_date, s]))
  const created: CookSession[] = []

  result.sessions.forEach((draft) => {
    if (draft.is_locked && lockedByDate.has(draft.cook_date)) return
    const dish = dishes.find((d) => d.id === draft.dish_id)
    const row: CookSession = {
      ...base(householdId),
      id: newId(),
      week_plan_id: plan.id,
      cook_date: draft.cook_date,
      source_type: 'dish',
      dish_id: draft.dish_id,
      protein_id: null,
      carb_id: null,
      veg_id: null,
      covers_days: draft.covers_days,
      servings: dish?.fixed_servings ?? settings.default_diners * draft.covers_days,
      estimated_minutes: draft.estimated_minutes,
      is_locked: false,
      is_cooked: false,
      note: null,
      covered_dates: null,
    }
    created.push(row)
  })

  if (created.length) await saveMany('cook_sessions', created)

  // Laid out from the stored rows, like every other change to the week, so a
  // kept cook whose leftovers were dragged to other days keeps them there.
  await relayoutDays(plan.id, days, [...locked, ...created])
  await trimCoverage(plan.id, settings)
  await save('week_plans', { ...plan, planning_params: params })
  await syncShoppingListAfterSessionChange(householdId, plan.id, settings.default_diners)

  return { ...result, made, undo: await undoSince(before) }
}

export interface SessionDraft {
  source_type: 'dish' | 'combo'
  dish_id?: string | null
  protein_id?: string | null
  carb_id?: string | null
  veg_id?: string | null
  minutes: number
}

/**
 * FR-2.3 / FR-3.6 — put a roulette result onto a day. It covers no more days
 * than it has room for (coverLimit), so the list doesn't buy for the rest. A
 * dish it replaces wasn't made after all, so it leaves the history too.
 */
export async function assignToDay(
  householdId: string,
  plan: WeekPlan,
  date: string,
  draft: SessionDraft,
  settings: HouseholdSettings,
  wantedDays = 1,
): Promise<CookSession> {
  const { sessions, days } = await loadWeek(plan.id)
  const coversDays = Math.min(wantedDays, coverLimit(date, days))

  // One cook per day: replace whatever was already there. A lock keeps a cook
  // safe from re-planning, not from the user picking another dish for that very
  // day; leaving it in place put two cooks on one day.
  const clashes = sessions.filter((s) => s.cook_date === date)
  for (const clash of clashes) {
    await remove('cook_sessions', clash)
    if (clash.is_cooked) await forgetCooked(clash)
  }

  const dish = draft.dish_id ? await db.dishes.get(draft.dish_id) : undefined
  const session: CookSession = {
    ...base(householdId),
    id: newId(),
    week_plan_id: plan.id,
    cook_date: date,
    source_type: draft.source_type,
    dish_id: draft.dish_id ?? null,
    protein_id: draft.protein_id ?? null,
    carb_id: draft.carb_id ?? null,
    veg_id: draft.veg_id ?? null,
    covers_days: coversDays,
    servings: dish?.fixed_servings ?? settings.default_diners * coversDays,
    estimated_minutes: draft.minutes,
    is_locked: false,
    is_cooked: false,
    note: null,
    covered_dates: null,
  }
  await save('cook_sessions', session)
  await relayoutDays(plan.id, days, [...sessions.filter((s) => s.cook_date !== date), session])
  // It may have landed on an earlier cook's leftovers.
  await trimCoverage(plan.id, settings)
  await syncShoppingListAfterSessionChange(householdId, plan.id, settings.default_diners)
  return session
}

/**
 * The id of a meal written down after its day had passed (logCooked). The id
 * itself is the mark, since the row has no field for one, and both phones can
 * tell it.
 */
const loggedId = (planId: string, date: string) => stableId(planId, 'logged', date)

/**
 * "מה בישלנו?" — a past day with nothing planned gets the dish that was made on
 * it, already marked as cooked, so it's in the history and the cooldown. It
 * stays off the shopping list (regenerateShoppingList): there's nothing to buy.
 */
export async function logCooked(
  householdId: string,
  plan: WeekPlan,
  date: string,
  dish: Dish,
  settings: HouseholdSettings,
): Promise<void> {
  const { sessions, days } = await loadWeek(plan.id)
  if (sessions.some((s) => s.cook_date === date)) return
  const session: CookSession = {
    ...base(householdId),
    id: loggedId(plan.id, date),
    week_plan_id: plan.id,
    cook_date: date,
    source_type: 'dish',
    dish_id: dish.id,
    protein_id: null,
    carb_id: null,
    veg_id: null,
    covers_days: 1,
    servings: dish.fixed_servings ?? settings.default_diners,
    estimated_minutes: dish.prep_time_minutes,
    is_locked: false,
    is_cooked: true,
    note: null,
    covered_dates: null,
  }
  await markCooked(householdId, session, true)
  await relayoutDays(plan.id, days, [...sessions, session])
}

/** How many people a cook feeds each day: the household's number, unless guests were set. */
export function sessionDiners(session: CookSession, settings: HouseholdSettings): number {
  const perDay = session.servings / Math.max(1, session.covers_days)
  return Number.isInteger(perDay) && perDay > 0 ? perDay : settings.default_diners
}

let stepping: Promise<void> = Promise.resolve()
/**
 * One more or one fewer person, counted from the stored row and one tap at a
 * time: two quick taps used to both count from the number on screen.
 */
export function stepSessionDiners(sessionId: string, by: number, settings: HouseholdSettings): Promise<void> {
  const step = async () => {
    const session = await db.cookSessions.get(sessionId)
    if (session && !session.deleted_at) {
      await setSessionDiners(session, sessionDiners(session, settings) + by, settings)
    }
  }
  stepping = stepping.then(step, step)
  return stepping
}

let ticking: Promise<void> = Promise.resolve()
/**
 * Ticks a shopping line, or unticks it, by what is stored and one tap at a time:
 * the second of two quick taps used to go by the row on screen, from before the
 * first one, and ticked the line again instead of taking the tick back.
 */
export function toggleBought(itemId: string): Promise<void> {
  const step = async () => {
    const item = await db.shoppingItems.get(itemId)
    if (item && !item.deleted_at) await save('shopping_items', { ...item, is_checked: !item.is_checked })
  }
  ticking = ticking.then(step, step)
  return ticking
}

/** "Guests on Friday": this one cook for a different number of people. */
export async function setSessionDiners(
  session: CookSession,
  diners: number,
  settings: HouseholdSettings,
): Promise<void> {
  await save('cook_sessions', { ...session, servings: Math.max(1, diners) * session.covers_days })
  await syncShoppingListAfterSessionChange(
    session.household_id,
    session.week_plan_id,
    settings.default_diners,
  )
}

/**
 * EC-20 — the household's number of diners changed: every cook still ahead that
 * was planned for the old number moves to the new one, and its list with it.
 * One set to its own number of guests keeps it.
 */
export async function applyDinersChange(
  householdId: string,
  before: number,
  after: number,
  today = toISODate(new Date()),
): Promise<void> {
  if (before === after) return
  const plans = alive(await db.weekPlans.where('household_id').equals(householdId).toArray()).filter(
    (p) => addDays(p.week_start_date, 6) >= today,
  )
  for (const plan of plans) {
    const { sessions } = await loadWeek(plan.id)
    const dishes = new Map(
      (await db.dishes.where('household_id').equals(householdId).toArray()).map((d) => [d.id, d]),
    )
    const affected = sessions.filter(
      (s) =>
        !s.is_cooked &&
        s.cook_date >= today &&
        !(s.dish_id && dishes.get(s.dish_id)?.fixed_servings) &&
        s.servings === before * s.covers_days,
    )
    if (affected.length === 0) continue
    await saveMany('cook_sessions', affected.map((s) => ({ ...s, servings: after * s.covers_days })))
    await regenerateShoppingList(householdId, plan, after)
  }
}

/** This week's and later cooks of a dish (or with a component) that haven't been made yet. */
export async function upcomingSessionsOf(
  itemId: string,
  householdId: string,
  today = toISODate(new Date()),
): Promise<CookSession[]> {
  return alive(await db.cookSessions.toArray()).filter(
    (s) =>
      s.household_id === householdId &&
      [s.dish_id, s.protein_id, s.carb_id, s.veg_id].includes(itemId) &&
      !s.is_cooked &&
      s.cook_date >= today,
  )
}

/** A dish's or component's ingredients changed: bring the lists it's on up to date. */
export async function refreshListsFor(
  itemId: string,
  householdId: string,
  settings: HouseholdSettings,
): Promise<void> {
  const planIds = new Set((await upcomingSessionsOf(itemId, householdId)).map((s) => s.week_plan_id))
  for (const planId of planIds) {
    await syncShoppingListAfterSessionChange(householdId, planId, settings.default_diners)
  }
}

/**
 * A dish's fixed amount was set, changed or cleared: its upcoming cooks take the
 * new amount. Without this, clearing "always for 8" left them reading as eight
 * guests.
 */
export async function applyFixedServings(dishId: string, householdId: string, settings: HouseholdSettings): Promise<void> {
  const dish = await db.dishes.get(dishId)
  const sessions = await upcomingSessionsOf(dishId, householdId)
  if (!dish || sessions.length === 0) return
  await saveMany(
    'cook_sessions',
    sessions.map((s) => ({ ...s, servings: dish.fixed_servings ?? settings.default_diners * s.covers_days })),
  )
}

/** A dish's or component's prep time changed: its upcoming cooks take the new one, on the card and in the reminder. */
export async function applyPrepTime(itemId: string, householdId: string): Promise<void> {
  const changed: CookSession[] = []
  for (const s of await upcomingSessionsOf(itemId, householdId)) {
    const estimated_minutes =
      s.source_type === 'dish'
        ? ((await db.dishes.get(s.dish_id ?? ''))?.prep_time_minutes ?? s.estimated_minutes)
        : comboMinutes(
            await Promise.all([s.protein_id, s.carb_id, s.veg_id].map((id) => (id ? db.components.get(id) : null))),
          )
    if (estimated_minutes !== s.estimated_minutes) changed.push({ ...s, estimated_minutes })
  }
  if (changed.length) await saveMany('cook_sessions', changed)
}

/** Set before cooks had their own number of people; see fixOldServings. */
const GUESTS_SINCE = Date.parse('2026-12-23T06:16:00Z')

/**
 * Once per phone. The shopping list used to ignore what a cook said it was for
 * and go by the household's number, so a cook planned before that number
 * changed can still carry the old one. It counts now, so it's corrected. Only
 * rows from before guests could be set, so nobody's guests are undone.
 *
 * A cook could also be set to cover up to a week, which the server never
 * accepted: it stayed on this phone, waiting to be sent. Those come down to
 * four days, deleted ones too, as their deletion was stuck the same way.
 */
export async function fixOldServings(householdId: string, today = toISODate(new Date())): Promise<void> {
  const key = `old_servings_fixed:${householdId}`
  if (await getMeta<boolean>(key, false)) return
  const settings = await settingsOf(householdId)
  const tooLong = (await db.cookSessions.toArray()).filter(
    (s) => s.household_id === householdId && s.covers_days > 4,
  )
  if (tooLong.length) {
    await saveMany(
      'cook_sessions',
      tooLong.map((s) => ({ ...s, covers_days: 4, servings: Math.round((s.servings / s.covers_days) * 4) })),
    )
    for (const planId of new Set(tooLong.map((s) => s.week_plan_id))) {
      const { sessions, days } = await loadWeek(planId)
      await relayoutDays(planId, days, sessions)
    }
  }
  const stale: CookSession[] = []
  for (const s of alive(await db.cookSessions.toArray())) {
    if (s.household_id !== householdId || s.is_cooked || s.cook_date < today) continue
    if (Date.parse(s.updated_at) >= GUESTS_SINCE) continue
    const fixed = s.dish_id ? (await db.dishes.get(s.dish_id))?.fixed_servings : null
    const servings = fixed ?? settings.default_diners * s.covers_days
    if (s.servings !== servings) stale.push({ ...s, servings })
  }
  if (stale.length) await saveMany('cook_sessions', stale)
  await setMeta(key, true)
}

/**
 * EC-3 — delete a dish and empty the cooks it was planned for. Resolves to a
 * function that puts all of it back.
 */
export async function deleteDish(dish: Dish, settings: HouseholdSettings): Promise<() => Promise<void>> {
  const affected = await upcomingSessionsOf(dish.id, dish.household_id)
  const snapshots: WeekSnapshot[] = []
  for (const planId of new Set(affected.map((s) => s.week_plan_id))) snapshots.push(await snapshotWeek(planId))
  if (affected.length) {
    await saveMany('cook_sessions', affected.map((s) => ({ ...s, dish_id: null, estimated_minutes: 0 })))
  }
  await remove('dishes', dish)
  for (const { planId } of snapshots) {
    await syncShoppingListAfterSessionChange(dish.household_id, planId, settings.default_diners)
  }
  const undos = await Promise.all(snapshots.map(undoSince))
  return async () => {
    await save('dishes', { ...dish, deleted_at: null })
    for (const undo of undos) await undo()
  }
}

/** FR-4.7 — changing coverage immediately re-flows the leftover days. */
export async function setCoversDays(
  session: CookSession,
  wantedDays: number,
  settings: HouseholdSettings,
): Promise<void> {
  const coversDays = Math.min(wantedDays, coverLimit(session.cook_date, (await loadWeek(session.week_plan_id)).days))
  const dish = session.dish_id ? await db.dishes.get(session.dish_id) : undefined
  await save('cook_sessions', {
    ...session,
    covers_days: coversDays,
    servings: dish?.fixed_servings ?? sessionDiners(session, settings) * coversDays,
  })
  const { sessions, days } = await loadWeek(session.week_plan_id)
  await relayoutDays(session.week_plan_id, days, sessions)
  await syncShoppingListAfterSessionChange(
    session.household_id,
    session.week_plan_id,
    settings.default_diners,
  )
}

/** A cook taken off the week wasn't made, so it leaves the history (and the cooldown) with it. */
export async function deleteSession(session: CookSession, settings: HouseholdSettings): Promise<void> {
  await remove('cook_sessions', session)
  if (session.is_cooked) await forgetCooked(session)
  const { sessions, days } = await loadWeek(session.week_plan_id)
  await relayoutDays(session.week_plan_id, days, sessions)
  await syncShoppingListAfterSessionChange(
    session.household_id,
    session.week_plan_id,
    settings.default_diners,
  )
}

export async function setDayRole(day: DaySlot, role: DaySlot['role']): Promise<void> {
  await save('day_slots', { ...day, role, cook_session_id: null })
  const { sessions, days } = await loadWeek(day.week_plan_id)
  // "Not cooking" on a day with a cook means that cook is off. Left in place,
  // it took the day straight back in the layout below, and nothing changed.
  const dropped = role === 'none' ? sessions.filter((s) => s.cook_date === day.date) : []
  for (const s of dropped) {
    await remove('cook_sessions', s)
    if (s.is_cooked) await forgetCooked(s)
  }
  await relayoutDays(
    day.week_plan_id,
    days.map((d) => (d.id === day.id ? { ...d, role, cook_session_id: null } : d)),
    sessions.filter((s) => !dropped.includes(s)),
  )
  const settings = await settingsOf(day.household_id)
  const trimmed = await trimCoverage(day.week_plan_id, settings)
  if (dropped.length || trimmed) {
    await syncShoppingListAfterSessionChange(day.household_id, day.week_plan_id, settings.default_diners)
  }
}

/**
 * Cooks that lost days they covered, to another cook or to a "not cooking" that
 * pushed them past the end of the week, come down to the days they still have.
 * Otherwise the list goes on buying for all of them. Call after relayoutDays; it
 * goes by the days as stored. One already made keeps its size, and so does one
 * whose leftovers were placed by hand.
 */
async function trimCoverage(planId: string, settings: HouseholdSettings): Promise<boolean> {
  const { sessions, days } = await loadWeek(planId)
  // With days still on their way, a cook would seem to have no room.
  if (days.length < 7) return false
  const trimmed: CookSession[] = []
  for (const s of sessions) {
    const covers_days = Math.min(s.covers_days, coverLimit(s.cook_date, days))
    if (s.is_cooked || s.covered_dates || covers_days === s.covers_days) continue
    const dish = s.dish_id ? await db.dishes.get(s.dish_id) : undefined
    trimmed.push({ ...s, covers_days, servings: dish?.fixed_servings ?? sessionDiners(s, settings) * covers_days })
  }
  if (trimmed.length) await saveMany('cook_sessions', trimmed)
  return trimmed.length > 0
}

/**
 * Drag-and-drop reordering in the day list (engine/weekSwap.ts has the
 * actual logic). A "block" is a whole session — its cook day and every day
 * currently linked to it as leftovers, moving together — or a single plain
 * day. Dates only ever change here; dish/component ids, servings, and the
 * shopping list (which doesn't key off dates) are untouched. Returns false
 * for an invalid drop (dropped on itself, on/across a locked session, or
 * on/across a "לא מבשלים" day) so the caller can snap the UI back without
 * having written anything.
 */
export async function swapWeekBlock(planId: string, fromDate: string, toDate: string): Promise<boolean> {
  const { sessions, days } = await loadWeek(planId)
  const live = sessions.filter((s) => !s.deleted_at)
  const units = buildWeekUnits(days, live.map((s) => ({ id: s.id, is_locked: s.is_locked })))
  const moves = planWeekSwap(units, fromDate, toDate)
  if (!moves) return false

  const updated = moves
    .map((m) => ({ session: live.find((s) => s.id === m.sessionId), newCookDate: m.newCookDate }))
    .filter((x): x is { session: CookSession; newCookDate: string } => !!x.session)
    .map(({ session, newCookDate }) => {
      // A session dragged as a whole block carries its covered_dates along
      // with it, unchanged relative to its own cook day — otherwise a
      // session whose leftover placement was custom-arranged (see
      // swapLeftoverDay below) would leave that leftover exactly where it
      // was, now completely disconnected from the session's new date. That
      // was a real bug: "Sunday cooks chicken, Monday still shows leftovers
      // from [whatever used to be here]" — the block moved, its custom
      // leftover day didn't.
      const shift = daysBetween(session.cook_date, newCookDate)
      const covered_dates = session.covered_dates ? session.covered_dates.map((d) => addDays(d, shift)) : null
      return { ...session, cook_date: newCookDate, covered_dates }
    })
  if (updated.length) await saveMany('cook_sessions', updated)

  const sessionsAfter = sessions.map((s) => updated.find((u) => u.id === s.id) ?? s)
  await relayoutDays(planId, days, sessionsAfter)
  return true
}

/**
 * The narrower case: dragging one leftover day on its own, not its cook
 * day — moves just that day (see engine/weekSwap.ts's planLeftoverSwap for
 * the exact valid-target rules). This is the one placement a plain
 * covers_days count can't express, hence covered_dates.
 *
 * Falls back to planLeftoverCookSwap when the target is a *different*
 * session's cook day: that session's whole cook date relocates to where the
 * leftover was, while the leftover's own session absorbs the vacated slot.
 */
export async function swapLeftoverDay(planId: string, fromDate: string, toDate: string): Promise<boolean> {
  const { sessions, days } = await loadWeek(planId)

  const moves = planLeftoverSwap(days, fromDate, toDate)
  if (moves) {
    const updated = moves
      .map((m) => ({ session: sessions.find((s) => s.id === m.sessionId), coveredDates: m.coveredDates }))
      .filter((x): x is { session: CookSession; coveredDates: string[] } => !!x.session)
      .map(({ session, coveredDates }) => ({ ...session, covered_dates: coveredDates }))
    if (updated.length) await saveMany('cook_sessions', updated)
    const sessionsAfter = sessions.map((s) => updated.find((u) => u.id === s.id) ?? s)
    await relayoutDays(planId, days, sessionsAfter)
    return true
  }

  const cookMove = planLeftoverCookSwap(
    days,
    sessions.map((s) => ({ id: s.id, is_locked: s.is_locked })),
    fromDate,
    toDate,
  )
  if (!cookMove) return false
  const [{ leftoverSessionId, leftoverCoveredDates, cookSessionId, newCookDate }] = cookMove

  const leftoverSession = sessions.find((s) => s.id === leftoverSessionId)
  const cookSession = sessions.find((s) => s.id === cookSessionId)
  if (!leftoverSession || !cookSession) return false

  // Same trick as swapWeekBlock: a custom leftover arrangement travels with
  // the cook day, shifted by the same delta, rather than being left behind
  // at its old absolute dates.
  const shift = daysBetween(cookSession.cook_date, newCookDate)
  const updated = [
    { ...leftoverSession, covered_dates: leftoverCoveredDates },
    {
      ...cookSession,
      cook_date: newCookDate,
      covered_dates: cookSession.covered_dates
        ? cookSession.covered_dates.map((d) => addDays(d, shift))
        : null,
    },
  ]
  await saveMany('cook_sessions', updated)
  const sessionsAfter = sessions.map((s) => updated.find((u) => u.id === s.id) ?? s)
  await relayoutDays(planId, days, sessionsAfter)
  return true
}

/**
 * Recompute which day belongs to which session. Days the user marked "not cooking"
 * are preserved; everything else is derived from the sessions — normally from
 * cook_date + covers_days, or from covered_dates directly for a session whose
 * leftover placement was custom-arranged (see engine/weekSwap.ts's isolated
 * single-leftover-day drag, the one case a plain day count can't express).
 */
export async function relayoutDays(
  planId: string,
  days: DaySlot[],
  sessions: CookSession[],
): Promise<void> {
  // In date order, so both phones lay the same cooks out the same way.
  const live = sessions
    .filter((s) => !s.deleted_at)
    .sort((x, y) => x.cook_date.localeCompare(y.cook_date) || x.id.localeCompare(y.id))
  const byDate = new Map(days.map((d) => [d.date, { ...d }]))
  // A day can arrive before the cook it points at. That isn't an empty day.
  const linked = days.map((d) => d.cook_session_id).filter((id): id is string => !!id)
  const known = new Set((await db.cookSessions.bulkGet(linked)).map((s) => s?.id))
  for (const day of byDate.values()) {
    if (day.role === 'none') continue
    if (day.cook_session_id && !known.has(day.cook_session_id)) continue
    day.role = 'empty'
    day.cook_session_id = null
  }

  const cookDates = new Set(live.map((s) => s.cook_date))
  // Leftovers the user put on a day of their own, of a dish that's locked: another
  // cook's leftovers pass over that day.
  const held = new Map(
    live.filter((s) => s.is_locked).flatMap((s) => (s.covered_dates ?? []).map((date) => [date, s.id] as const)),
  )
  const heldByOther = (date: string, s: CookSession) => held.has(date) && held.get(date) !== s.id
  for (const session of live) {
    const cookDay = byDate.get(session.cook_date)
    if (!cookDay) continue
    cookDay.role = 'cook'
    cookDay.cook_session_id = session.id

    if (session.covered_dates) {
      for (const date of session.covered_dates) {
        const day = byDate.get(date)
        if (!day || day.role === 'none' || cookDates.has(date) || heldByOther(date, session)) continue
        day.role = 'leftovers'
        day.cook_session_id = session.id
      }
      continue
    }

    let placed = 1
    let cursor = session.cook_date
    while (placed < session.covers_days) {
      cursor = addDays(cursor, 1)
      const day = byDate.get(cursor)
      if (!day) break
      if (day.role === 'none') continue
      if (cookDates.has(cursor)) break
      if (heldByOther(cursor, session)) continue
      day.role = 'leftovers'
      day.cook_session_id = session.id
      placed++
    }
  }

  // Compared with what's stored now, not with `days`: a sync may have written since they were read.
  const stored = new Map((await db.daySlots.bulkGet(days.map((d) => d.id))).map((d) => [d?.id, d]))
  const changed = [...byDate.values()].filter((d) => {
    const original = stored.get(d.id)
    return !original || original.role !== d.role || original.cook_session_id !== d.cook_session_id
  })
  if (changed.length) await saveMany('day_slots', changed)
  void planId
}

async function historyOfDay(householdId: string, date: string): Promise<CookHistory[]> {
  return alive(await db.cookHistory.where('household_id').equals(householdId).toArray()).filter(
    (h) => h.cooked_on === date,
  )
}

/** Takes a cook back out of the history. */
async function forgetCooked(session: CookSession): Promise<void> {
  const ids = [session.dish_id, session.protein_id, session.carb_id, session.veg_id].filter(Boolean)
  for (const row of await historyOfDay(session.household_id, session.cook_date)) {
    if (ids.includes(row.entity_id)) await remove('cook_history', row)
  }
}

/** FR-5.1 — one history row per component that took part. */
export async function markCooked(
  householdId: string,
  session: CookSession,
  cooked: boolean,
): Promise<void> {
  await save('cook_sessions', { ...session, is_cooked: cooked })

  if (!cooked) return forgetCooked(session)

  const existing = await historyOfDay(householdId, session.cook_date)
  const entries: CookHistory[] = []
  const push = (entity_type: CookHistory['entity_type'], entity_id: string | null) => {
    if (!entity_id) return
    if (existing.some((h) => h.entity_id === entity_id)) return
    entries.push({
      ...base(householdId),
      id: newId(),
      entity_type,
      entity_id,
      cooked_on: session.cook_date,
    })
  }

  if (session.source_type === 'dish') {
    push('dish', session.dish_id)
  } else {
    push('protein', session.protein_id)
    push('carb', session.carb_id)
    push('veg', session.veg_id)
  }
  if (entries.length) await saveMany('cook_history', entries)
}

/**
 * Keep the shopping list in step with whatever just changed the week's
 * dishes — a roulette assignment, a servings/coverage change, a deleted
 * cook, a wizard re-roll. There's no separate confirm step: the list just
 * always reflects whatever is currently planned.
 */
async function syncShoppingListAfterSessionChange(
  householdId: string,
  weekPlanId: string,
  diners: number,
): Promise<void> {
  const plan = await db.weekPlans.get(weekPlanId)
  if (!plan) return
  await regenerateShoppingList(householdId, plan, diners)
}

/**
 * Set once this phone has worked its lists out by the current rules (cleanOldData).
 * Until then a line can grow just because the app was updated, in the first
 * sync's repair as well as in the cleanup itself, and that unticks nothing. So
 * the number goes up with every change to how amounts are worked out.
 */
export const listRulesKey = (householdId: string) => `qa_cleanup_7:${householdId}`

/**
 * What was bought of the lines whose amount has changed since: line id → the
 * amount it was ticked at, and the stamp of the row this phone then wrote. Any
 * later change to the row (a tick by hand, the other phone) makes it void. On
 * this phone only; what the others see is the tick itself.
 */
type Bought = Record<string, { amount: string; at: string }>
const boughtKey = (planId: string) => `bought_amounts:${planId}`

/**
 * FR-7 — rebuild the automatic part of the list.
 * Manual rows survive untouched, and check marks survive for any auto row that is
 * still on the list (FR-7.6 / FR-7.7 / EC-20), unless more of it is needed now
 * than was bought. The tick comes back when the amount does.
 */
export async function regenerateShoppingList(
  householdId: string,
  plan: WeekPlan,
  diners: number,
  /** Worked out after a sync, not after something done on this phone (see saveMany). */
  derived = false,
): Promise<void> {
  const { sessions } = await loadWeek(plan.id)
  const [dishes, components, existing, rulesApplied, boughtBefore] = await Promise.all([
    db.dishes.where('household_id').equals(householdId).toArray(),
    db.components.where('household_id').equals(householdId).toArray(),
    db.shoppingItems.where('week_plan_id').equals(plan.id).toArray(),
    getMeta<boolean>(listRulesKey(householdId), false),
    getMeta<Bought>(boughtKey(plan.id), {}),
  ])

  const computed = buildShoppingList({
    sessions: sessions.filter((s) => s.id !== loggedId(plan.id, s.cook_date)),
    dishes: new Map(dishes.map((d) => [d.id, d])),
    components: new Map(components.map((c) => [c.id, c])),
    diners,
  })

  const live = alive(existing)
  const previousAuto = new Map<string, ShoppingItem>()
  /** Lines just made of two: the amount on the one that stays is only its own half. */
  const joined = new Set<string>()
  for (const item of live.filter((i) => i.source === 'auto')) {
    // Two phones could each add the same line back when ids were random. One
    // stays, bought if either was.
    const key = currentKey(item)
    const twin = previousAuto.get(key)
    if (twin) {
      await remove('shopping_items', item)
      // Two spellings that used to be lines of their own ("קישוא", "קישואים")
      // are bought only if both were.
      if (item.match_key !== twin.match_key) joined.add(key)
      const bought =
        item.match_key === twin.match_key
          ? item.is_checked || twin.is_checked
          : item.is_checked && twin.is_checked
      if (bought !== twin.is_checked) {
        previousAuto.set(key, await save('shopping_items', { ...twin, is_checked: bought }))
      }
    } else {
      previousAuto.set(key, item)
    }
  }

  /** How much of a line was bought, as far as this phone knows. Null for none. */
  const boughtOf = (prev: ShoppingItem): string | null => {
    const earlier = boughtBefore[prev.id]
    if (earlier && Date.parse(earlier.at) === Date.parse(prev.updated_at)) return earlier.amount
    return prev.is_checked ? prev.quantity_text : null
  }
  const stillBought = (prev: ShoppingItem, key: string, amount: string): boolean => {
    if (prev.is_checked && (!rulesApplied || joined.has(key))) return true
    const bought = boughtOf(prev)
    const more = bought === null ? null : compareQuantities(bought, amount)
    return more === null ? prev.is_checked : more <= 0
  }

  const rows: ShoppingItem[] = computed.map((item) => {
    const prev = previousAuto.get(item.match_key)
    return {
      ...base(householdId),
      id: prev?.id ?? stableId(plan.id, 'item', item.match_key),
      week_plan_id: plan.id,
      name: item.name,
      quantity_text: item.quantity_text,
      aisle: item.aisle,
      source: 'auto',
      is_checked: !!prev && stillBought(prev, item.match_key, item.quantity_text),
      match_key: item.match_key,
    }
  })

  const keptKeys = new Set(computed.map((c) => c.match_key))
  for (const [key, stale] of previousAuto) {
    if (!keptKeys.has(key)) await remove('shopping_items', stale)
  }

  // Only what really changed. Rewriting the whole list on every change stamped
  // every line as newest, and could undo a line the other phone had just
  // ticked off in the shop.
  const changed = rows.filter((row) => {
    const prev = previousAuto.get(row.match_key)
    return (
      !prev ||
      prev.name !== row.name ||
      prev.quantity_text !== row.quantity_text ||
      prev.aisle !== row.aisle ||
      prev.is_checked !== row.is_checked
    )
  })
  const saved = new Map(changed.length ? (await saveMany('shopping_items', changed, derived)).map((r) => [r.id, r]) : [])

  const bought: Bought = {}
  for (const row of rows) {
    const prev = previousAuto.get(row.match_key)
    const amount = prev && rulesApplied && !joined.has(row.match_key) ? boughtOf(prev) : null
    if (amount !== null && amount !== row.quantity_text)
      bought[row.id] = { amount, at: (saved.get(row.id) ?? prev!).updated_at }
  }
  if (JSON.stringify(bought) !== JSON.stringify(boughtBefore)) await setMeta(boughtKey(plan.id), bought)
}

export type { Dish, Component }
