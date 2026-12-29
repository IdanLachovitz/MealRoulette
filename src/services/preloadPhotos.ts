import { useEffect } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { alive } from '../db/repo'
import { dishPhotoUrl } from '../db/photos'
import { useApp } from '../state'

/** Photos already fetched in this visit, so a re-render never fetches one twice. */
const done = new Set<string>()
/**
 * The loaded images are kept, not just fetched: a browser is free to drop a
 * decoded picture nobody holds on to, and then the library would decode it
 * again on the way past it.
 */
const kept: HTMLImageElement[] = []
/** How many photos load at once, so the first screen's own requests aren't stuck behind 70 others. */
const PARALLEL = 4

async function loadAll(urls: string[]) {
  const queue = urls.filter((u) => !done.has(u))
  queue.forEach((u) => done.add(u))
  const next = async (): Promise<void> => {
    const url = queue.shift()
    if (!url) return
    const img = new Image()
    img.decoding = 'async'
    img.src = url
    kept.push(img)
    // decode() resolves once the picture is ready to paint; a photo that
    // fails to load is simply skipped (the library shows its placeholder).
    await img.decode().catch(() => undefined)
    return next()
  }
  await Promise.all(Array.from({ length: PARALLEL }, next))
}

/**
 * Loads every library dish's photo as soon as the app opens, in the
 * background, so scrolling the library (or a week of cooks) for the first
 * time never shows empty frames filling in one by one. It starts once the
 * first screen has settled (idle time), a few photos at a time, and only
 * fetches the photos the household's settings actually show (AI or real).
 * Photos stored in the dish itself (data URLs) need no fetching and are
 * skipped.
 */
export function usePreloadDishPhotos(householdId: string | undefined) {
  const { settings } = useApp()
  const urls = useLiveQuery(
    async () => {
      if (!householdId) return []
      const dishes = alive(await db.dishes.where('household_id').equals(householdId).toArray())
      const all = dishes.map((d) => dishPhotoUrl(d, settings)).filter((u): u is string => !!u && !u.startsWith('data:'))
      return [...new Set(all)]
    },
    [householdId, settings.photo_source, settings.my_photos],
    [] as string[],
  )
  const key = urls.join('\n')
  useEffect(() => {
    if (urls.length === 0) return
    const start = () => void loadAll(urls)
    // Safari has no requestIdleCallback.
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(start, { timeout: 1500 })
      return () => cancelIdleCallback(id)
    }
    const id = setTimeout(start, 300)
    return () => clearTimeout(id)
    // `key` stands for the list's contents; a new array with the same photos
    // shouldn't start over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
}
