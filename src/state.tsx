import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from './db/db'
import { currentHouseholdId, save } from './db/repo'
import { applySeedMains, applySeedTimes } from './db/seed'
import type { MyPhotos } from './db/photos'
import { DEFAULT_SETTINGS } from './types'
import type { Household, HouseholdSettings } from './types'
import { getSyncState, onPlanChange, startSync, subscribeSync } from './sync/sync'
import { writeWaitingRecipes } from './services/recipes'
import { cleanOldData } from './services/cleanup'
import { opening, readHousehold } from './services/opening'
import { fixOldServings, repairWeeks } from './services/week'

onPlanChange((householdId) => repairWeeks(householdId))

interface ToastMessage {
  id: number
  text: string
  actionLabel?: string
  onAction?: () => void
}

interface AppState {
  /** Null while `ready` is false, and after that only when there is no kitchen yet. */
  household: Household | null
  /** The household's settings, plus the photos chosen on this phone alone (never saved with them). */
  settings: HouseholdSettings & { my_photos: MyPhotos }
  ready: boolean
  updateSettings: (patch: Partial<HouseholdSettings>) => Promise<void>
  toast: (text: string, action?: { label: string; onAction: () => void }) => void
  theme: 'light' | 'dark' | 'system'
  setTheme: (t: 'light' | 'dark' | 'system') => void
  /** `theme` with 'system' resolved against the OS preference — what's
   *  actually on screen right now, for UI (like the topbar's sun/moon
   *  toggle) that needs to show or react to the effective mode rather than
   *  the raw three-way setting. */
  resolvedTheme: 'light' | 'dark'
}

const NO_PHOTOS: MyPhotos = {}
const Ctx = createContext<AppState | null>(null)

export function useApp(): AppState {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useApp outside provider')
  return ctx
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [householdId, setHouseholdId] = useState<string | null | undefined>(undefined) // undefined: not read yet
  const [toasts, setToasts] = useState<ToastMessage[]>([])
  const [theme, setThemeState] = useState<'light' | 'dark' | 'system'>(
    () => (localStorage.getItem('theme') as 'light' | 'dark' | 'system') ?? 'system',
  )
  // Only consulted while theme === 'system' — tracked live so the topbar
  // toggle's icon flips immediately if the OS switches modes while the app
  // is open, not just on next load.
  const [systemPrefersDark, setSystemPrefersDark] = useState(
    () => window.matchMedia('(prefers-color-scheme: dark)').matches,
  )

  useEffect(() => {
    const mql = window.matchMedia('(prefers-color-scheme: dark)')
    const handler = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches)
    mql.addEventListener('change', handler)
    return () => mql.removeEventListener('change', handler)
  }, [])

  useEffect(() => {
    void currentHouseholdId().then((id) => setHouseholdId(id || null))
  }, [])

  // Re-read the household id after onboarding writes it.
  const refreshHousehold = useCallback(async () => {
    const id = await currentHouseholdId()
    setHouseholdId(id || null)
  }, [])

  useEffect(() => {
    const handler = () => void refreshHousehold()
    window.addEventListener('household-changed', handler)
    return () => window.removeEventListener('household-changed', handler)
  }, [refreshHousehold])

  // No default: undefined is "still being read", which null ("there is none")
  // used to stand for too, so the welcome screen flashed on every open. When
  // the id changes it keeps the last answer until the new one is in.
  const householdRead = useLiveQuery(() => readHousehold(householdId), [householdId])

  useEffect(() => {
    if (!householdId) return
    // One after the other: both may rewrite the same dish.
    const seedFixes = applySeedMains(householdId)
      .then(() => applySeedTimes(householdId))
      .catch((e) => console.warn('[seed]', e))
    // Before the first sync, so cooks go by their corrected numbers from the start.
    let stop: (() => void) | null = null
    let cancelled = false
    let stopWaiting: (() => void) | null = null
    // Once the first sync is through, or there is none to wait for. After a
    // failed one it waits for the next.
    const cleanWhenSynced = () => {
      if (!['idle', 'signed_out', 'off'].includes(getSyncState().state)) return
      stopWaiting?.()
      stopWaiting = null
      // After the seed's corrected times, which it hands on to planned cooks.
      void seedFixes.then(() => cleanOldData(householdId)).catch((e) => console.warn('[cleanup]', e))
    }
    void fixOldServings(householdId)
      .catch((e) => console.warn('[servings]', e))
      .then(() => {
        if (cancelled) return
        stop = startSync(householdId)
        stopWaiting = subscribeSync(cleanWhenSynced)
        cleanWhenSynced()
      })
    // Recipes of dishes added offline, or just before the app was last closed.
    const writeRecipes = () => void writeWaitingRecipes().catch((e) => console.warn('[recipes]', e))
    writeRecipes()
    window.addEventListener('online', writeRecipes)
    return () => {
      cancelled = true
      stopWaiting?.()
      window.removeEventListener('online', writeRecipes)
      stop?.()
    }
  }, [householdId])

  useEffect(() => {
    const root = document.documentElement
    if (theme === 'system') root.removeAttribute('data-theme')
    else root.setAttribute('data-theme', theme)
    localStorage.setItem('theme', theme)

    // The status bar's colour follows the wallpaper now, so it's set in
    // App.tsx rather than here.
  }, [theme])

  const myPhotos = useLiveQuery(
    async (): Promise<MyPhotos> =>
      Object.fromEntries((await db.photoChoices.toArray()).filter((c) => c.use === 'mine').map((c) => [c.dish_id, c.mine])),
    [],
  )

  const { ready, household } = opening(householdId, householdRead, myPhotos !== undefined)

  // Merged with the defaults so a household saved before a settings key existed
  // still reads a real value for it instead of undefined.
  const settings = useMemo(
    () => ({ ...DEFAULT_SETTINGS, ...(household?.settings ?? {}), my_photos: myPhotos ?? NO_PHOTOS }),
    [household?.settings, myPhotos],
  )

  // One at a time, each onto the stored row: two changes close together both
  // started from the one on screen, and the second put back what the first changed.
  const settingsWrites = useRef<Promise<void>>(Promise.resolve())
  const updateSettings = useCallback(
    (patch: Partial<HouseholdSettings>) => {
      const write = async () => {
        const current = householdId ? await db.households.get(householdId) : undefined
        if (current) await save('households', { ...current, settings: { ...current.settings, ...patch } })
      }
      settingsWrites.current = settingsWrites.current.then(write, write)
      return settingsWrites.current
    },
    [householdId],
  )

  const toast = useCallback(
    (text: string, action?: { label: string; onAction: () => void }) => {
      const id = Date.now() + Math.random()
      setToasts((t) => [
        ...t,
        { id, text, actionLabel: action?.label, onAction: action?.onAction },
      ])
      window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5200)
    },
    [],
  )

  const resolvedTheme: 'light' | 'dark' =
    theme === 'system' ? (systemPrefersDark ? 'dark' : 'light') : theme

  const value = useMemo<AppState>(
    () => ({
      household,
      settings,
      ready,
      updateSettings,
      toast,
      theme,
      setTheme: setThemeState,
      resolvedTheme,
    }),
    [household, settings, ready, updateSettings, toast, theme, resolvedTheme],
  )

  const current = toasts[toasts.length - 1]

  return (
    <Ctx.Provider value={value}>
      {children}
      {current && (
        <div className="toast" role="status" aria-live="polite">
          <span style={{ flex: 1 }}>{current.text}</span>
          {current.actionLabel && (
            <button
              className="toast__action"
              onClick={() => {
                current.onAction?.()
                setToasts((t) => t.filter((x) => x.id !== current.id))
              }}
            >
              {current.actionLabel}
            </button>
          )}
        </div>
      )}
    </Ctx.Provider>
  )
}

export function notifyHouseholdChanged(): void {
  window.dispatchEvent(new Event('household-changed'))
}

/** Small hook so the top bar can show sync status without prop-drilling. */
export function useSyncStatus() {
  const [status, setStatus] = useState(getSyncState())
  useEffect(() => subscribeSync(() => setStatus(getSyncState())), [])
  return status
}
