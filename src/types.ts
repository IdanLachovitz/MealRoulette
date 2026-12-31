// Domain model — mirrors section 5 of the spec (meal-planner-spec-he-v1.1.md).

export type ComponentType = 'protein' | 'carb' | 'veg'
export type Effort = 'קל' | 'בינוני' | 'מושקע'
export type Unit = 'גרם' | 'ק"ג' | 'יח\'' | 'כוס' | 'כף' | 'כפית' | 'מ"ל' | 'ליטר'
export type Aisle = 'ירקות' | 'בשר ודגים' | 'מוצרי חלב' | 'יבשים' | 'קפואים' | 'תבלינים' | 'אחר'

export const AISLES: Aisle[] = ['ירקות', 'בשר ודגים', 'מוצרי חלב', 'יבשים', 'קפואים', 'תבלינים', 'אחר']
export const UNITS: Unit[] = ['גרם', 'ק"ג', "יח'", 'כוס', 'כף', 'כפית', 'מ"ל', 'ליטר']
export const COMPONENT_LABEL: Record<ComponentType, string> = {
  protein: 'חלבון',
  carb: 'פחמימה',
  veg: 'ירק',
}
/** For counting: "9 חלבונים · 10 פחמימות". */
export const COMPONENT_LABEL_PLURAL: Record<ComponentType, string> = {
  protein: 'חלבונים',
  carb: 'פחמימות',
  veg: 'ירקות',
}

export interface Ingredient {
  name: string
  quantity: number | null
  unit: Unit | null
  /** Salt, oil, spices — not multiplied by diners. Spec FR-7.3. */
  is_scalable: boolean
  aisle: Aisle
  /** What the dish is built around — one or two per dish. Absent on older data = false. */
  is_main?: boolean
}

/** Fields every synced row carries, for the write queue and LWW resolution. */
export interface Synced {
  id: string
  household_id: string
  updated_at: string
  deleted_at: string | null
}

export interface Dish extends Synced {
  name: string
  prep_time_minutes: number
  effort: Effort
  tags: string[]
  base_servings: number
  /** When set, the dish is always cooked in this amount regardless of diners.
   *  Nothing in the app sets it any more (the field was more confusing than
   *  useful); a value from an older backup is still respected. */
  fixed_servings: number | null
  /** Ceiling on how many days one cook of this dish can cover. */
  max_cover_days: number
  ingredients: Ingredient[]
  /** False = never suggested, only picked by hand. Read both flags through dishOffer (engine/offer.ts). */
  is_active: boolean
  /** Switched off: not suggested and not offered for picking — never released by the cooldown-relaxation pass. */
  is_excluded: boolean
  image_url: string | null
  created_by: string | null
  /** How to cook it — set on a dish saved from an AI suggestion. Absent on older data. */
  recipe?: DishRecipe | null
  /** A real, freely licensed photo found online, with the credit its license requires (see db/photos.ts). */
  real_photo?: DishRealPhoto | null
  /** ♥ — drawn more often by the roulette and the planner (see engine/roulette.ts). Absent on older data. */
  is_favorite?: boolean | null
  /** The account that last changed the photo, so another phone can tell a partner's from its user's own. */
  photo_by?: string | null
}

/** Who took a free-licensed photo and under which license — shown in the credits. */
export interface PhotoCredit {
  title: string
  creator: string | null
  creator_url: string | null
  /** 'by' | 'by-sa' | 'cc0' | 'pdm' */
  license: string
  license_version: string | null
  license_url: string | null
  /** The photo's own page (Flickr, Wikimedia Commons, …). */
  landing: string
}

export interface DishRealPhoto extends PhotoCredit {
  /** Compressed data URL, like an uploaded photo. */
  image_url: string
}

export interface DishRecipe {
  steps: string[]
  tips: string[]
  /** The page it was read from, for a recipe that came from a link. */
  source?: string
}

export interface Component extends Synced {
  name: string
  type: ComponentType
  prep_time_minutes: number
  base_servings: number
  ingredients: Ingredient[]
  is_active: boolean
  is_excluded: boolean
}

export type WeekStatus = 'draft' | 'active' | 'archived'

export interface PlanningParams {
  cook_days_count: number
  include_leftovers: boolean
  /** null = no limit */
  max_prep_time: number | null
  /**
   * The exact days to cook, each with its own prep-time ceiling. When set it
   * replaces cook_days_count (how many) and max_prep_time (how long) — the
   * planner cooks on these dates only. Absent on plans made before it existed.
   */
  cook_days?: CookDayChoice[] | null
}

export interface CookDayChoice {
  date: string
  /** null = no limit */
  max_prep_time: number | null
}

export interface WeekPlan extends Synced {
  week_start_date: string // YYYY-MM-DD
  planning_params: PlanningParams
  status: WeekStatus
}

export type SourceType = 'dish' | 'combo'

export interface CookSession extends Synced {
  week_plan_id: string
  cook_date: string
  source_type: SourceType
  dish_id: string | null
  protein_id: string | null
  carb_id: string | null
  veg_id: string | null
  /** 1..4, includes the cook day itself. */
  covers_days: number
  servings: number
  estimated_minutes: number
  is_locked: boolean
  is_cooked: boolean
  note: string | null
  /**
   * Normally null — leftover placement is derived purely from cook_date +
   * covers_days (relayoutDays in services/week.ts). Set only when a single
   * leftover day has been dragged on its own (see engine/weekSwap.ts) to an
   * arbitrary date, which a pure covers_days count can't express: the
   * session's full leftover-date list (cook_date excluded), sorted. When
   * set, relayoutDays uses these exact dates instead of deriving them.
   */
  covered_dates: string[] | null
}

export type DayRole = 'cook' | 'leftovers' | 'none' | 'empty'

export interface DaySlot extends Synced {
  week_plan_id: string
  date: string
  role: DayRole
  cook_session_id: string | null
}

export type HistoryEntity = 'dish' | 'protein' | 'carb' | 'veg'

export interface CookHistory extends Synced {
  entity_type: HistoryEntity
  entity_id: string
  cooked_on: string
}

export interface ShoppingItem extends Synced {
  week_plan_id: string
  name: string
  quantity_text: string
  aisle: Aisle
  source: 'auto' | 'manual'
  is_checked: boolean
  /** Stable key used to re-match auto items across regenerations, so check marks survive. */
  match_key: string
}

/**
 * Something currently sitting in the fridge/pantry — a leftover, an open
 * ingredient, anything on hand. Purely local: unlike everything else in this
 * file it doesn't extend Synced or go through the outbox, because "what's in
 * my fridge right now" is inherently per-location and doesn't need — or
 * survive — merging across devices the way a shared shopping list does.
 */
export interface FridgeItem {
  id: string
  household_id: string
  name: string
  created_at: string
}

export interface HouseholdSettings {
  default_diners: number
  dish_cooldown_days: number
  component_cooldown_days: number
  veg_enabled: boolean
  week_starts_on: 0 | 1
  default_cook_days_count: number
  max_prep_time_filter: number | null
  /** FR-6.1 — the "מעל 40 דק'" chip needs a lower bound, not an upper one. */
  min_prep_time_filter: number | null
  /** Show hand-picked real photos where the starter library has one (see db/photos.ts). */
  photo_source: PhotoSource
  /** Dishes to ask whether their amounts are for one day (services/amounts.ts). Missing: not looked for yet. */
  check_amounts?: string[]
}

export type PhotoSource = 'ai' | 'real'

export const DEFAULT_SETTINGS: HouseholdSettings = {
  default_diners: 2,
  dish_cooldown_days: 14,
  component_cooldown_days: 5,
  veg_enabled: true,
  week_starts_on: 0,
  default_cook_days_count: 3,
  max_prep_time_filter: null,
  min_prep_time_filter: null,
  photo_source: 'ai',
}

/**
 * FR-6.1 — the four filter chips. `max` is inclusive ("עד 40" keeps 40),
 * `min` is exclusive ("מעל 40" drops 40). Both null = "הכל".
 */
export interface TimeFilter {
  max: number | null
  min: number | null
}

export const NO_TIME_FILTER: TimeFilter = { max: null, min: null }

export function isFiltered(filter: TimeFilter): boolean {
  return filter.max !== null || filter.min !== null
}

export interface Household extends Synced {
  name: string
  invite_code: string
  settings: HouseholdSettings
}
