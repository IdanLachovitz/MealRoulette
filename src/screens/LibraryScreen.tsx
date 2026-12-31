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
  FoldCard,
  Notice,
  NumberInput,
  Sheet,
  SheetName,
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
import { IngredientsEditor, namedOnly } from './IngredientsEditor'
import { cookIngredients, RecipeSteps } from './AiRecipeSheet'
import { dishPhotoUrl } from '../db/photos'
import { linkedRecipe, writtenRecipe } from '../services/recipes'
import { RecipeLink } from '../components/RecipeLink'
import { fileToCompressedDataUrl, markUploaded } from '../engine/image'
import { MAX_PREP_MINUTES } from '../engine/prepTime'
import { soaksOvernight } from '../engine/soak'
import { dishImageErrorText, generateDishImageWithAi, generateDishRecipe, type LinkedRecipe } from '../sync/ai'
import { passesTimeFilter } from '../engine/planner'
import { matchesSearch } from '../engine/search'
import { libraryCount } from '../engine/words'
import { applyFixedServings, applyPrepTime, deleteDish, refreshListsFor, upcomingSessionsOf } from '../services/week'
import { formatMinutes } from '../engine/dates'
import type { Component, ComponentType, Dish } from '../types'
import { COMPONENT_LABEL, isFiltered, NO_TIME_FILTER } from '../types'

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
  )
  const loading = dishesQuery === undefined || components === undefined

  const filter = useMemo(
    () => ({ max: settings.max_prep_time_filter, min: settings.min_prep_time_filter }),
    [settings.max_prep_time_filter, settings.min_prep_time_filter],
  )
  const query = search.trim().toLowerCase()

  const source = useMemo(
    (): (Dish | Component)[] => (tab === 'dish' ? dishes : (components ?? []).filter((c) => c.type === tab)),
    [tab, dishes, components],
  )
  const visible = useMemo(() => {
    return source
      .filter((item) => passesTimeFilter(item.prep_time_minutes, filter))
      .filter((item) => matchesSearch(item, query))
      .filter((item) => !(favOnly && tab === 'dish') || !!(item as Dish).is_favorite)
      .sort((a, b) => a.name.localeCompare(b.name, 'he'))
  }, [tab, source, filter, query, favOnly])
  const photoRows = usePhotoChoices(dishes, settings.photo_source)
  const undecided = photoRows.filter((r) => !r.use)
  const [choosingPhotos, setChoosingPhotos] = useState(false)

  const showingFavs = favOnly && tab === 'dish'
  // The list is empty because of the time filter: without it there'd be something.
  const hiddenByTime =
    isFiltered(filter) &&
    source.some((item) => matchesSearch(item, query) && (!showingFavs || !!(item as Dish).is_favorite))
  const setFilter = (v: typeof filter) =>
    void updateSettings({ max_prep_time_filter: v.max, min_prep_time_filter: v.min })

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

  const count = libraryCount(
    loading ? undefined : visible.length,
    tab !== 'dish' ? 'component' : showingFavs ? 'favorite' : 'dish',
    excludedCount,
  )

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
      {/* A space while loading, so the line keeps its height and place. */}
      <HeaderSubtitle>{count ?? '\u00a0'}</HeaderSubtitle>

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
          onChange={setFilter}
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

      {loading ? null : visible.length === 0 ? (
        <EmptyState
          icon="📋"
          title={
            hiddenByTime
              ? 'אין כאן כלום בזמן הכנה כזה'
              : query
                ? 'אין התאמות לחיפוש'
                : showingFavs
                  ? 'אין עדיין מנות מועדפות'
                  : 'אין כאן עדיין כלום'
          }
          body={
            hiddenByTime
              ? 'בחר זמן הכנה אחר, או נקה את הסינון.'
              : query
                ? 'נסה שם אחר, או נקה את החיפוש.'
                : showingFavs
                  ? 'לחץ על הלב שליד מנה כדי לסמן אותה כמועדפת.'
                  : 'שם וזמן הכנה מספיקים כדי לשמור. מצרכים אפשר להשלים אחר כך — או אף פעם.'
          }
          action={
            hiddenByTime ? (
              <button className="btn btn--primary" onClick={() => setFilter(NO_TIME_FILTER)}>
                נקה סינון
              </button>
            ) : showingFavs ? undefined : (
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

/** What a page saves: its draft without the ingredient rows that have no name yet. */
const toSave = <T extends Dish | Component>(draft: T): T => ({ ...draft, ingredients: namedOnly(draft.ingredients) })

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
  const shownDish = useMemo(() => [draft], [draft])
  const photoRow = usePhotoChoices(shownDish, settings.photo_source)[0]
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
        await applyPrepTime(dish.id, householdId)
        await refreshListsFor(dish.id, householdId, settings)
      })()
    },
    // Only on the way out, with the settings the sheet was opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  const patch = (p: Partial<Dish>) => {
    const next = { ...draft, ...p }
    if ('ingredients' in p || 'base_servings' in p || 'fixed_servings' in p || 'max_cover_days' in p || 'prep_time_minutes' in p)
      listStale.current = true
    setDraft(next)
    void save('dishes', toSave(next))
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
      void save('dishes', toSave(next))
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
      patch({ image_url: markUploaded(await fileToCompressedDataUrl(file)) })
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
        patchLatest({ image_url: result.image })
        const next = { ...latestDraft.current, image_url: result.image }
        // Said out loud, or the button seems to have done nothing.
        if (dishPhotoUrl(next, { photo_source: settings.photo_source }) !== result.image) {
          toast('תמונת ה־AI נשמרה, אבל בהגדרות בחרת להציג תמונות אמיתיות')
        }
      } else {
        toast(dishImageErrorText(result.error))
      }
    } finally {
      setAiPhotoBusy(false)
    }
  }

  /** Like patch, for an answer that took a while: onto the draft as it is now. */
  const patchLatest = (p: Partial<Dish>) => {
    const next = { ...latestDraft.current, ...p }
    if ('ingredients' in p || 'prep_time_minutes' in p) listStale.current = true
    setDraft(next)
    void save('dishes', toSave(next))
  }

  /** Puts a recipe read from a link on the dish, in place of what was there. */
  const onLinkRead = (found: LinkedRecipe) => {
    const { recipe, ingredients, base_servings, prep_time_minutes } = latestDraft.current
    patchLatest(linkedRecipe(found, latestDraft.current.max_cover_days))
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
    <Sheet
      title={draft.name}
      heading={<SheetName label="שם המנה" value={name} onChange={setName} onDone={() => void rename()} />}
      onClose={onClose}
    >
      {/* One size for each kind of text on the page (theme.css). */}
      <div className="dish-settings">
      {/* The picture and its buttons right under the name, where it's seen
          first. */}
      <div className={photoRow ? 'shot-choice' : undefined} style={{ marginBottom: 10 }}>
        <DishPicture className="dish-shot" name={draft.name} imageUrl={dishPhotoUrl(draft, settings)} />
        {photoRow && <PhotoSwitch row={photoRow} />}
      </div>

      <Field group label="תמונה" hint="תמונה של המנה — נוצרת אוטומטית ב-AI, או מהמצלמה והגלריה.">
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
        amountsFor={
          draft.max_cover_days > 1 ? `הכמויות הן לכל ${draft.max_cover_days} הימים של המנה ביחד.` : undefined
        }
      />

      <EditCard
        title="זמן וכמויות"
        editLabel="עריכת זמן וכמויות"
        summary={[
          formatMinutes(draft.prep_time_minutes) + (soaksOvernight(draft.recipe) ? ' והשריה בלילה שלפני' : ''),
          draft.base_servings === 1 ? 'סועד אחד' : `${draft.base_servings} סועדים`,
          draft.max_cover_days === 1 ? 'ליום אחד' : `ל־${draft.max_cover_days} ימים`,
        ].join(', ')}
      >
        {/* The same − and + as on a planned dish's page. The time goes five
            minutes at a press, to the round number; it can be typed too, since
            three hours is a lot of presses away. */}
        <div className="step-row">
          <span className="label">זמן הכנה:</span>
          <Stepper
            value={draft.prep_time_minutes}
            min={1}
            max={MAX_PREP_MINUTES}
            onStep={(by) => {
              // Out of the box first: while it's being typed in, it keeps its own text.
              if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur()
              const at = draft.prep_time_minutes / 5
              patch({ prep_time_minutes: Math.min(MAX_PREP_MINUTES, Math.max(1, 5 * (by > 0 ? Math.floor(at) + 1 : Math.ceil(at) - 1))) })
            }}
            label="זמן הכנה בדקות"
            lessLabel="פחות זמן הכנה"
            moreLabel="יותר זמן הכנה"
          >
            <label className="counter__value counter__typed">
              <NumberInput
                value={draft.prep_time_minutes}
                min={1}
                max={MAX_PREP_MINUTES}
                onCommit={(prep_time_minutes) => patch({ prep_time_minutes })}
                label="זמן הכנה בדקות"
              />
              דק׳
            </label>
          </Stepper>
        </div>

        <div className="step-row">
          <span className="label">מספיק לכמה ימים:</span>
          <CoverDaysStepper value={draft.max_cover_days} onChange={(max_cover_days) => patch({ max_cover_days })} />
        </div>

        <div className="step-row">
          <span className="label">לכמה סועדים:</span>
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

        <span className="field__hint">
          המצרכים של המנה הם לכל הימים האלה ביחד. התכנון לא יציע בישול ליותר ימים ממה שקבעת.
        </span>
      </EditCard>

      {draft.recipe && draft.recipe.steps.length > 0 && (
        <FoldCard title="אופן ההכנה" count={draft.recipe.steps.length}>
          <RecipeSteps
            recipe={draft.recipe}
            cook={{ title: draft.name, ingredients: cookIngredients(draft) }}
          />
        </FoldCard>
      )}

      <div className="card" style={{ marginTop: 14 }}>
        <div className="ing-title">להציע לי את המנה</div>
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
                const undo = await deleteDish(toSave(draft), settings)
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
      </div>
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
  const { settings, toast } = useApp()
  const [draft, setDraft] = useState<Component>(component)
  // What's typed in the title, kept apart so the name can't be saved empty.
  const [name, setName] = useState(component.name)
  // As in DishSheet: combos planned with it get their new amounts on closing.
  const listStale = useRef(false)
  useEffect(
    () => () => {
      if (!listStale.current) return
      void applyPrepTime(component.id, component.household_id).then(() =>
        refreshListsFor(component.id, component.household_id, settings),
      )
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  const patch = (p: Partial<Component>) => {
    const next = { ...draft, ...p }
    if ('ingredients' in p || 'base_servings' in p || 'prep_time_minutes' in p) listStale.current = true
    setDraft(next)
    void save('components', toSave(next))
  }

  /** As when adding one: no two of the same kind share a name. */
  const latestDraft = useRef(draft)
  latestDraft.current = draft
  const isTaken = async (called: string, type: ComponentType) =>
    alive(await db.components.where('household_id').equals(component.household_id).toArray()).some(
      (c) => c.id !== component.id && c.type === type && c.name.trim() === called,
    )
  const changeType = async (type: ComponentType) => {
    if (type === latestDraft.current.type) return
    if (await isTaken(latestDraft.current.name.trim(), type)) {
      toast(`כבר יש ${COMPONENT_LABEL[type]} בשם הזה`)
      return
    }
    const next = { ...latestDraft.current, type }
    setDraft(next)
    void save('components', toSave(next))
  }
  const rename = async () => {
    const typed = name.trim()
    const taken = await isTaken(typed, latestDraft.current.type)
    const current = latestDraft.current
    if (taken) toast(`כבר יש ${COMPONENT_LABEL[current.type]} בשם הזה`)
    setName(taken || !typed ? current.name : typed)
    if (taken || !typed || typed === current.name) return
    const next = { ...current, name: typed }
    setDraft(next)
    void save('components', toSave(next))
  }

  return (
    <Sheet title={draft.name} heading={<SheetName label="שם הרכיב" value={name} onChange={setName} onDone={() => void rename()} />} onClose={onClose}>
      <div className="dish-settings">
      <Field group label="סוג">
        <div className="chips">
          {(['protein', 'carb', 'veg'] as ComponentType[]).map((t) => (
            <button
              key={t}
              className="chip"
              aria-pressed={draft.type === t}
              onClick={() => void changeType(t)}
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
            min={1}
            max={MAX_PREP_MINUTES}
            onCommit={(prep_time_minutes) => patch({ prep_time_minutes })}
          />
        </Field>
        <Field label="לכמה סועדים">
          <NumberInput
            value={draft.base_servings}
            min={1}
            max={30}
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
          <div className="ing-title">להציע לי את הרכיב</div>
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
          await remove('components', toSave(draft))
          onDeleted(() => void save('components', { ...toSave(draft), deleted_at: null }))
        }}
      >
        מחיקת הרכיב
      </button>
      </div>
    </Sheet>
  )
}
