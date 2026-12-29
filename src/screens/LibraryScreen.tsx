import { dishOffer, offerFlags } from '../engine/offer'
import type { DishOffer } from '../engine/offer'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { alive, remove, save } from '../db/repo'
import { useApp } from '../state'
import {
  CoverDaysStepper,
  EditCard,
  EmptyState,
  Field,
  Notice,
  NumberInput,
  Sheet,
  Stepper,
  Switch,
  TimeFilterButton,
} from '../components/ui'
import { Icon } from '../components/Icon'
import { DishPicture } from '../components/DishArt'
import { DishRow } from '../components/DishRow'
import { GlassSegmented } from '../components/GlassSegmented'
import { choosePhotos, PhotoChoiceSheet, PhotoSwitch, usePhotoChoices } from '../components/PhotoChoices'
import { HeaderActions, HeaderSubtitle, useWallpaper } from '../components/shell'
import { QuickAddDish } from './QuickAddDish'
import { IngredientsEditor } from './IngredientsEditor'
import { cookIngredients, RecipeSteps } from './AiRecipeSheet'
import { dishPhotoUrl, realPhotoOf } from '../db/photos'
import { fetchRealPhoto } from '../services/dishPhotos'
import { linkedRecipe, writtenRecipe } from '../services/recipes'
import { RecipeLink } from '../components/RecipeLink'
import { fileToCompressedDataUrl } from '../engine/image'
import { dishImageErrorText, generateDishImageWithAi, generateDishRecipe, type LinkedRecipe } from '../sync/ai'
import { passesTimeFilter } from '../engine/planner'
import { matchesSearch } from '../engine/search'
import { applyFixedServings, deleteDish, refreshListsFor, upcomingSessionsOf } from '../services/week'
import { formatMinutes } from '../engine/dates'
import type { Component, ComponentType, Dish } from '../types'
import { COMPONENT_LABEL } from '../types'

type Tab = 'dish' | ComponentType

export function LibraryScreen({ householdId }: { householdId: string }) {
  const { settings, updateSettings, toast } = useApp()
  const [tab, setTab] = useState<Tab>('dish')
  // The heart in the header: only the dishes marked as favorites.
  const [favOnly, setFavOnly] = useState(false)
  const [adding, setAdding] = useState(false)
  const [editingDish, setEditingDish] = useState<Dish | null>(null)
  const [editingComponent, setEditingComponent] = useState<Component | null>(null)
  const [search, setSearch] = useState('')

  // undefined until read, so "אין כאן עדיין כלום" never flashes on the way in.
  const dishesQuery = useLiveQuery(
    async () => alive(await db.dishes.where('household_id').equals(householdId).toArray()),
    [householdId],
  )
  const dishes = useMemo(() => dishesQuery ?? [], [dishesQuery])
  const components = useLiveQuery(
    async () => alive(await db.components.where('household_id').equals(householdId).toArray()),
    [householdId],
    [] as Component[],
  )

  const filter = useMemo(
    () => ({ max: settings.max_prep_time_filter, min: settings.min_prep_time_filter }),
    [settings.max_prep_time_filter, settings.min_prep_time_filter],
  )
  const query = search.trim().toLowerCase()

  const visible = useMemo(() => {
    const source: (Dish | Component)[] =
      tab === 'dish' ? (dishes ?? []) : (components ?? []).filter((c) => c.type === tab)
    return source
      .filter((item) => passesTimeFilter(item.prep_time_minutes, filter))
      .filter((item) => matchesSearch(item, query))
      .filter((item) => !(favOnly && tab === 'dish') || !!(item as Dish).is_favorite)
      .sort((a, b) => a.name.localeCompare(b.name, 'he'))
  }, [tab, dishes, components, filter, query, favOnly])
  const photoRows = usePhotoChoices(dishes, settings.photo_source)
  const undecided = photoRows.filter((r) => !r.use)
  const [choosingPhotos, setChoosingPhotos] = useState(false)

  const showingFavs = favOnly && tab === 'dish'

  const excludedCount = [...(dishes ?? []), ...(components ?? [])].filter(
    (i) => i.is_excluded,
  ).length

  // The wallpaper is a mosaic of the library's own dishes: the first six
  // with a photo, in the list's order.
  const mosaic = useMemo(
    () =>
      [...(dishes ?? [])]
        .sort((a, b) => a.name.localeCompare(b.name, 'he'))
        .map((d) => dishPhotoUrl(d, settings))
        .filter((u): u is string => !!u)
        .slice(0, 6),
    [dishes, settings],
  )
  useWallpaper(mosaic)

  const noun = tab === 'dish' ? (visible.length === 1 ? 'מנה' : 'מנות') : visible.length === 1 ? 'פריט' : 'פריטים'

  return (
    <div className="library">
      <HeaderActions>
        {/* Icon only, the same size as the theme and settings buttons next
            to it: with a text label the three buttons were wider than the
            room beside the title on a phone, and "המאגר" slid underneath. */}
        <button
          type="button"
          className="btn btn--primary btn--icon"
          aria-label={tab === 'dish' ? 'מנה חדשה' : 'הוספה'}
          title={tab === 'dish' ? 'מנה חדשה' : 'הוספה'}
          onClick={() => setAdding(true)}
        >
          <Icon name="add" size={22} />
        </button>
        {/* Favorites only, between "+" and settings; a dish tab thing, as
            only dishes have favorites. */}
        {tab === 'dish' && (
          <button
            type="button"
            className={`btn btn--icon ${favOnly ? 'btn--fav-on' : 'btn--glass'}`}
            aria-pressed={favOnly}
            aria-label={favOnly ? 'הצגת כל המנות' : 'הצגת המועדפות בלבד'}
            title={favOnly ? 'כל המנות' : 'מועדפות בלבד'}
            onClick={() => setFavOnly((on) => !on)}
          >
            <Icon name="heart" size={20} filled={favOnly} />
          </button>
        )}
      </HeaderActions>
      <HeaderSubtitle>
        {visible.length} {noun}
        {showingFavs && ' מועדפות'}
        {excludedCount > 0 && `, ${excludedCount} כבויים`}
      </HeaderSubtitle>

      {/* The search and the prep-time filter share a row, the filter as the
          same one button that opens its four choices as on the roulette
          (TimeFilterButton), instead of a whole row of four chips. */}
      <div className="library-bar">
        <label className="search glass">
          <Icon name="search" size={22} />
          <input
            type="search"
            value={search}
            aria-label="חיפוש במאגר"
            placeholder="חיפוש מנה או מצרך"
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <TimeFilterButton
          value={filter}
          onChange={(v) =>
            void updateSettings({ max_prep_time_filter: v.max, min_prep_time_filter: v.min })
          }
        />
      </div>

      {/* Just four fixed tabs that must always read as one row — see
          .chips--fit — rather than the default scrolling `.chips`, which
          let the last tab run past the edge on a narrow phone. */}
      <div className="chips chips--fit" style={{ marginBottom: 10 }} role="tablist">
        {(['dish', 'protein', 'carb', 'veg'] as Tab[]).map((t) => (
          <button
            key={t}
            role="tab"
            className="chip"
            aria-selected={tab === t}
            aria-pressed={tab === t}
            onClick={() => setTab(t)}
          >
            {t === 'dish' ? 'מנות' : COMPONENT_LABEL[t]}
          </button>
        ))}
      </div>

      {tab === 'dish' && undecided.length > 0 && (
        <Notice onDismiss={() => void choosePhotos(undecided, 'shared')}>
          {undecided.length === 1
            ? `ל${undecided[0].dish.name} יש תמונה אחרת אצל השותף. `
            : `ל־${undecided.length} מנות יש תמונה אחרת אצל השותף. `}
          <button
            type="button"
            className="btn btn--sm btn--primary"
            style={{ marginTop: 6 }}
            onClick={() => setChoosingPhotos(true)}
          >
            בחירת תמונות
          </button>
        </Notice>
      )}
      {choosingPhotos && <PhotoChoiceSheet rows={photoRows} onClose={() => setChoosingPhotos(false)} />}

      {dishesQuery === undefined ? null : visible.length === 0 ? (
        <EmptyState
          icon="📋"
          title={query ? 'אין התאמות לחיפוש' : showingFavs ? 'אין עדיין מנות מועדפות' : 'אין כאן עדיין כלום'}
          body={
            query
              ? 'נסה שם אחר, או נקה את החיפוש.'
              : showingFavs
                ? 'לחץ על הלב שליד מנה כדי לסמן אותה כמועדפת.'
                : 'שם וזמן הכנה מספיקים כדי לשמור. מצרכים אפשר להשלים אחר כך — או אף פעם.'
          }
          action={
            showingFavs ? undefined : (
              <button className="btn btn--primary" onClick={() => setAdding(true)}>
                הוספה
              </button>
            )
          }
        />
      ) : (
        <ul className="dish-list">
          {visible.map((item) => {
            if (tab === 'dish') {
              const dish = item as Dish
              return (
                <DishRow
                  key={dish.id}
                  dish={dish}
                  imageUrl={dishPhotoUrl(dish, settings)}
                  onOpen={() => setEditingDish(dish)}
                />
              )
            }
            return (
              <li key={item.id} className="dish-list__item">
                <button
                  type="button"
                  className={`dish-row glass dish-row--plain${item.is_active && !item.is_excluded ? '' : ' dish-row--off'}`}
                  onClick={() => setEditingComponent(item as Component)}
                >
                  <span className="dish-row__body">
                    <span className="dish-row__name">
                      {item.name}
                      {item.is_excluded && <Icon name="ban" size={16} aria-label="כבוי" />}
                      {!item.is_active && !item.is_excluded && <Icon name="moon" size={16} aria-label="כבוי" />}
                    </span>
                    <span className="meta meta--sm">
                      <span>
                        <Icon name="clock" size={16} />
                        {formatMinutes(item.prep_time_minutes)}
                      </span>
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {adding && (
        <Sheet title="הוספה למאגר" onClose={() => setAdding(false)}>
          <QuickAddDish
            householdId={householdId}
            defaultKind={tab}
            onDone={() => setAdding(false)}
          />
        </Sheet>
      )}

      {editingDish && (
        <DishSheet
          dish={editingDish}
          householdId={householdId}
          onClose={() => setEditingDish(null)}
          onDeleted={(undo) => {
            toast('המנה נמחקה', { label: 'בטל', onAction: undo })
            setEditingDish(null)
          }}
        />
      )}

      {editingComponent && (
        <ComponentSheet
          component={editingComponent}
          onClose={() => setEditingComponent(null)}
          onDeleted={(undo) => {
            toast('הרכיב נמחק', { label: 'בטל', onAction: undo })
            setEditingComponent(null)
          }}
        />
      )}
    </div>
  )
}

const OFFERS: { value: DishOffer; label: string; hint: string }[] = [
  { value: 'always', label: 'תמיד', hint: 'הרולטה והתכנון יכולים להציע אותה, ואפשר גם לבחור אותה בעצמך.' },
  { value: 'mine', label: 'רק בבחירה שלי', hint: 'לא תוצע ברולטה ובתכנון. תופיע רק כשאתה בוחר מהמאגר.' },
  { value: 'off', label: 'כבוי', hint: 'נשארת במאגר, אבל לא מוצעת ולא מופיעה בבחירה.' },
]

/**
 * A component is only ever used to build a combo, so for it on and off are
 * enough. Turning it off marks it excluded, so it shows in Settings' list of
 * what is off and can be brought back from there; turning it on clears both
 * flags, so one switched off the old way (not active) comes back too.
 */
const offered = (item: { is_active: boolean; is_excluded: boolean }) => item.is_active && !item.is_excluded
const offerPatch = (on: boolean) => (on ? { is_active: true, is_excluded: false } : { is_excluded: true })

function DishSheet({
  dish,
  householdId,
  onClose,
  onDeleted,
}: {
  dish: Dish
  householdId: string
  onClose: () => void
  onDeleted: (undo: () => void) => void
}) {
  const { toast, settings } = useApp()
  const [draft, setDraft] = useState<Dish>(dish)
  // The name being typed is kept apart from the draft: every other change saves
  // the whole draft, and would have saved a half-typed or taken name with it.
  const [name, setName] = useState(dish.name)
  const realPhoto = realPhotoOf(draft)
  const shownDish = useMemo(() => [draft], [draft])
  const photoRow = usePhotoChoices(shownDish, settings.photo_source)[0]
  const [realBusy, setRealBusy] = useState(false)
  // Photo pages already shown for this dish, so "another" never repeats one.
  const [triedReal, setTriedReal] = useState<string[]>(() => (realPhoto ? [realPhoto.credit.landing] : []))
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [photoBusy, setPhotoBusy] = useState(false)
  const [aiPhotoBusy, setAiPhotoBusy] = useState(false)
  const [recipeBusy, setRecipeBusy] = useState(false)
  const [linkOpen, setLinkOpen] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  // The recipe request takes a while — edits made meanwhile must survive it,
  // so it patches the latest draft rather than the one it started from.
  const latestDraft = useRef(draft)
  latestDraft.current = draft

  // A new dish's recipe is written in the background and can land while its page
  // is open. Without taking it in, the next edit here would save over it.
  const stored = useLiveQuery(() => db.dishes.get(dish.id), [dish.id])
  useEffect(() => {
    if (!stored?.recipe) return
    setDraft((d) =>
      d.recipe
        ? d
        : {
            ...d,
            recipe: stored.recipe,
            ...(d.ingredients.length ? {} : { ingredients: stored.ingredients, base_servings: stored.base_servings }),
          },
    )
  }, [stored])

  // EC-3 — deleting a dish that is scheduled has to say what it will break.
  const affected = useLiveQuery(
    () => upcomingSessionsOf(dish.id, householdId),
    [dish.id, householdId],
    [],
  )

  // New amounts reach the shopping list when the sheet closes, once, rather
  // than on every keystroke in the ingredients.
  const listStale = useRef(false)
  useEffect(
    () => () => {
      if (!listStale.current) return
      const fixedChanged = latestDraft.current.fixed_servings !== dish.fixed_servings
      void (async () => {
        if (fixedChanged) await applyFixedServings(dish.id, householdId, settings)
        await refreshListsFor(dish.id, householdId, settings)
      })()
    },
    // Only on the way out, with the settings the sheet was opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  const patch = (p: Partial<Dish>) => {
    const next = { ...draft, ...p }
    if ('ingredients' in p || 'base_servings' in p || 'fixed_servings' in p) listStale.current = true
    setDraft(next)
    void save('dishes', next)
  }

  /** Dishes are matched by name (the starter library, a restored backup), so two can't share one. */
  const rename = async () => {
    const typed = name.trim()
    const taken = alive(await db.dishes.where('household_id').equals(householdId).toArray()).some(
      (d) => d.id !== dish.id && d.name.trim() === typed,
    )
    const current = latestDraft.current
    if (typed && !taken) {
      setName(typed)
      if (typed === current.name) return
      const next = { ...current, name: typed }
      setDraft(next)
      void save('dishes', next)
      return
    }
    if (taken) toast('כבר יש מנה בשם הזה')
    setName(current.name)
  }

  const onPickPhoto = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = '' // lets the same file be re-picked later
    if (!file) return
    setPhotoBusy(true)
    try {
      patch({ image_url: await fileToCompressedDataUrl(file) })
    } catch {
      toast('לא הצלחתי לטעון את התמונה')
    } finally {
      setPhotoBusy(false)
    }
  }

  /** "Didn't like it" / "not accurate" escape hatch — always overwrites
   *  whatever photo is there now, AI-generated, seeded, or manually uploaded. */
  const onRegeneratePhoto = async () => {
    setAiPhotoBusy(true)
    try {
      const result = await generateDishImageWithAi(draft.name, draft.ingredients.map((i) => i.name))
      if ('image' in result) {
        patch({ image_url: result.image })
      } else {
        toast(dishImageErrorText(result.error))
      }
    } finally {
      setAiPhotoBusy(false)
    }
  }

  /** Finds a real photo online (or a different one than now) and keeps it on the dish. */
  const onFindRealPhoto = async () => {
    setRealBusy(true)
    try {
      const photo = await fetchRealPhoto(draft, triedReal)
      if (!photo) {
        toast('לא מצאתי תמונה אמיתית מתאימה. אפשר לנסות שוב.')
        return
      }
      setTriedReal((prev) => [...prev, photo.landing])
      const next = { ...latestDraft.current, real_photo: photo }
      setDraft(next)
      void save('dishes', next)
      if (settings.photo_source !== 'real') toast('נמצאה תמונה אמיתית — היא מוצגת כשבהגדרות נבחר "תמונות אמיתיות".')
    } finally {
      setRealBusy(false)
    }
  }

  /** Like patch, for an answer that took a while: onto the draft as it is now. */
  const patchLatest = (p: Partial<Dish>) => {
    const next = { ...latestDraft.current, ...p }
    if ('ingredients' in p) listStale.current = true
    setDraft(next)
    void save('dishes', next)
  }

  /** Puts a recipe read from a link on the dish, in place of what was there. */
  const onLinkRead = (found: LinkedRecipe) => {
    const { recipe, ingredients, base_servings, prep_time_minutes } = latestDraft.current
    patchLatest(linkedRecipe(found))
    setLinkOpen(false)
    toast('המתכון מהקישור במנה, למטה תחת "אופן ההכנה"', {
      label: 'בטל',
      // Read again: the page may be closed by now, and its draft out of date.
      onAction: () =>
        void (async () => {
          const before = { recipe: recipe ?? null, ingredients, base_servings, prep_time_minutes }
          const current = await db.dishes.get(dish.id)
          if (!current) return
          await save('dishes', { ...current, ...before })
          setDraft((d) => ({ ...d, ...before }))
          await refreshListsFor(dish.id, householdId, settings)
        })(),
    })
  }

  /** Has the AI write steps for this dish from its own ingredients and amounts. */
  const onGenerateRecipe = async () => {
    setRecipeBusy(true)
    try {
      const recipe = await generateDishRecipe(draft)
      if (!recipe) {
        toast('לא הצלחתי לכתוב מתכון. אפשר לנסות שוב.')
        return
      }
      patchLatest(writtenRecipe(latestDraft.current, recipe))
      // The steps show further down than the button, maybe off the screen.
      toast('המתכון מוכן, למטה תחת "אופן ההכנה"')
    } finally {
      setRecipeBusy(false)
    }
  }

  return (
    <Sheet title={draft.name} onClose={onClose}>
      <Field label="שם">
        <input
          className="field__input"
          value={name}
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => void rename()}
        />
      </Field>

      {/* The picture and its buttons right under the name, where it's seen
          first. */}
      <div className={photoRow ? 'shot-choice' : undefined} style={{ marginBottom: 10 }}>
        <DishPicture className="dish-shot" name={draft.name} imageUrl={dishPhotoUrl(draft, settings)} />
        {photoRow && <PhotoSwitch row={photoRow} />}
      </div>

      <Field label="תמונה (אופציונלי)" hint="תמונה של המנה — נוצרת אוטומטית ב-AI, או מהמצלמה והגלריה.">
        {/* One row, so the labels are a word or two; the full wording is in
            each button's aria-label and tooltip. */}
        <div className="photo-actions">
          <button
            type="button"
            className="btn btn--ghost"
            aria-label={draft.image_url ? 'שינוי תמונה מהגלריה' : 'בחירה מהגלריה'}
            title={draft.image_url ? 'שינוי תמונה מהגלריה' : 'בחירה מהגלריה'}
            disabled={photoBusy || aiPhotoBusy}
            onClick={() => fileInputRef.current?.click()}
          >
            {photoBusy ? 'טוען…' : 'מהגלריה 🏞️'}
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            aria-label={draft.image_url ? 'יצירת תמונה מחדש (AI)' : 'יצירת תמונה (AI)'}
            title={draft.image_url ? 'יצירת תמונה מחדש (AI)' : 'יצירת תמונה (AI)'}
            disabled={photoBusy || aiPhotoBusy}
            onClick={() => void onRegeneratePhoto()}
          >
            {aiPhotoBusy ? 'יוצר…' : 'AI 🎨'}
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            aria-label={realPhoto ? 'תמונה אמיתית אחרת' : 'חיפוש תמונה אמיתית'}
            title={realPhoto ? 'תמונה אמיתית אחרת' : 'חיפוש תמונה אמיתית'}
            disabled={realBusy}
            onClick={() => void onFindRealPhoto()}
          >
            {realBusy ? 'מחפש…' : 'אמיתית 🔎'}
          </button>
          {draft.image_url && (
            <button
              type="button"
              className="btn btn--ghost btn--icon"
              aria-label="הסרת תמונה"
              title="הסרת תמונה"
              onClick={() => patch({ image_url: null })}
            >
              ✕
            </button>
          )}
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={(e) => void onPickPhoto(e)}
        />
      </Field>

      <div className="photo-actions" style={{ marginBottom: 14 }}>
        <button
          type="button"
          className="btn btn--ghost"
          disabled={recipeBusy}
          onClick={() => void onGenerateRecipe()}
        >
          {recipeBusy ? 'כותב ובודק מתכון…' : draft.recipe ? 'מתכון חדש (AI) 🔄' : 'יצירת מתכון (AI) 📖'}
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
      {linkOpen && <RecipeLink onRead={onLinkRead} />}

      <IngredientsEditor
        ingredients={draft.ingredients}
        onChange={(ingredients) => patch({ ingredients })}
      />

      <EditCard
        title="זמן וכמויות"
        editLabel="עריכת זמן וכמויות"
        summary={[
          formatMinutes(draft.prep_time_minutes),
          draft.base_servings === 1 ? 'לסועד אחד' : `ל־${draft.base_servings} סועדים`,
          draft.max_cover_days === 1 ? 'מספיק ליום אחד' : `מספיק ל־${draft.max_cover_days} ימים`,
        ].join(', ')}
      >
        {/* The same − and + as on a planned dish's page. The time goes five
            minutes at a press, to the round number; it can be typed too, since
            three hours is a lot of presses away. */}
        <div className="step-row">
          <span className="label">זמן הכנה</span>
          <Stepper
            value={draft.prep_time_minutes}
            min={0}
            max={Infinity}
            onStep={(by) => {
              // Out of the box first: while it's being typed in, it keeps its own text.
              if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur()
              const at = draft.prep_time_minutes / 5
              patch({ prep_time_minutes: Math.max(0, 5 * (by > 0 ? Math.floor(at) + 1 : Math.ceil(at) - 1)) })
            }}
            label="זמן הכנה בדקות"
            lessLabel="פחות זמן הכנה"
            moreLabel="יותר זמן הכנה"
          >
            <label className="counter__value counter__typed">
              <NumberInput
                value={draft.prep_time_minutes}
                min={0}
                onCommit={(prep_time_minutes) => patch({ prep_time_minutes })}
                label="זמן הכנה בדקות"
              />
              דק׳
            </label>
          </Stepper>
        </div>

        <div className="field">
          <div className="step-pair">
            <div>
              <span className="label">מספיק לכמה ימים</span>
              <CoverDaysStepper value={draft.max_cover_days} onChange={(max_cover_days) => patch({ max_cover_days })} />
            </div>
            <div>
              <span className="label">לכמה סועדים</span>
              <Stepper
                value={draft.base_servings}
                min={1}
                max={30}
                onStep={(by) => patch({ base_servings: draft.base_servings + by })}
                label="מספר סועדים"
                lessLabel="סועד אחד פחות"
                moreLabel="סועד אחד יותר"
              />
            </div>
          </div>
          <span className="field__hint">התכנון לא יציע בישול ליותר ימים מזה.</span>
        </div>
      </EditCard>

      {draft.recipe && draft.recipe.steps.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <div className="label" style={{ marginBottom: 8 }}>
            אופן ההכנה
          </div>
          <RecipeSteps
            recipe={draft.recipe}
            cook={{ title: draft.name, ingredients: cookIngredients(draft) }}
          />
        </div>
      )}

      <div className="card" style={{ marginTop: 14 }}>
        <div style={{ fontSize: 16.5 }}>להציע לי את המנה</div>
        <GlassSegmented
          label="להציע לי את המנה"
          value={dishOffer(draft)}
          options={OFFERS}
          onChange={(value) => patch(offerFlags(value))}
        />
        <div className="field__hint" aria-live="polite">
          {OFFERS.find((o) => o.value === dishOffer(draft))!.hint}
        </div>
      </div>

      {confirmDelete ? (
        <div style={{ marginTop: 14 }}>
          <Notice warn>
            {affected && affected.length > 0
              ? affected.length === 1
                ? 'המנה משובצת לבישול אחד שעוד לא בושל. הוא יתרוקן.'
                : `המנה משובצת ל־${affected.length} בישולים שעוד לא בושלו. הם יתרוקנו.`
              : 'למחוק את המנה מהמאגר? אפשר במקום זה לכבות אותה.'}
          </Notice>
          <div className="row">
            <button className="btn btn--ghost" style={{ flex: 1 }} onClick={() => setConfirmDelete(false)}>
              ביטול
            </button>
            <button
              className="btn btn--danger"
              style={{ flex: 1 }}
              onClick={async () => {
                listStale.current = false
                const undo = await deleteDish(draft, settings)
                onDeleted(() => void undo())
              }}
            >
              מחיקה
            </button>
          </div>
        </div>
      ) : (
        <button
          className="btn btn--danger btn--block"
          style={{ marginTop: 14 }}
          onClick={() => setConfirmDelete(true)}
        >
          מחיקת המנה
        </button>
      )}
      <span className="sr-only">{householdId}</span>
    </Sheet>
  )
}

function ComponentSheet({
  component,
  onClose,
  onDeleted,
}: {
  component: Component
  onClose: () => void
  onDeleted: (undo: () => void) => void
}) {
  const { settings } = useApp()
  const [draft, setDraft] = useState<Component>(component)
  // As in DishSheet: combos planned with it get their new amounts on closing.
  const listStale = useRef(false)
  useEffect(
    () => () => {
      if (listStale.current) void refreshListsFor(component.id, component.household_id, settings)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  const patch = (p: Partial<Component>) => {
    const next = { ...draft, ...p }
    if ('ingredients' in p || 'base_servings' in p) listStale.current = true
    setDraft(next)
    void save('components', next)
  }

  return (
    <Sheet title={draft.name} onClose={onClose}>
      <Field label="שם">
        <input
          className="field__input"
          value={draft.name}
          maxLength={60}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          onBlur={() => draft.name.trim() && patch({ name: draft.name.trim() })}
        />
      </Field>

      <Field label="סוג">
        <div className="chips">
          {(['protein', 'carb', 'veg'] as ComponentType[]).map((t) => (
            <button
              key={t}
              className="chip"
              aria-pressed={draft.type === t}
              onClick={() => patch({ type: t })}
            >
              <span className={`dot dot--${t}`} aria-hidden="true" /> {COMPONENT_LABEL[t]}
            </button>
          ))}
        </div>
      </Field>

      <div className="row" style={{ gap: 10 }}>
        <Field label="זמן הכנה (דק׳)">
          <NumberInput
            value={draft.prep_time_minutes}
            min={0}
            onCommit={(prep_time_minutes) => patch({ prep_time_minutes })}
          />
        </Field>
        <Field label="לכמה סועדים">
          <NumberInput
            value={draft.base_servings}
            min={1}
            onCommit={(base_servings) => patch({ base_servings })}
          />
        </Field>
      </div>

      <IngredientsEditor
        ingredients={draft.ingredients}
        onChange={(ingredients) => patch({ ingredients })}
      />

      <div className="card row row--between" style={{ marginTop: 14 }}>
        <div>
          <div style={{ fontSize: 16.5 }}>להציע לי את הרכיב</div>
          <div className="field__hint">כבוי, הוא נשאר במאגר ולא עולה בהרכבת ארוחה.</div>
        </div>
        <Switch
          checked={offered(draft)}
          onChange={(v) => patch(offerPatch(v))}
          label="להציע לי את הרכיב"
        />
      </div>

      <button
        className="btn btn--danger btn--block"
        style={{ marginTop: 14 }}
        onClick={async () => {
          await remove('components', draft)
          onDeleted(() => void save('components', { ...draft, deleted_at: null }))
        }}
      >
        מחיקת הרכיב
      </button>
    </Sheet>
  )
}
