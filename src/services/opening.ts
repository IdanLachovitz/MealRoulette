/**
 * What the app shows while it opens: an empty screen, the welcome screen, or
 * the kitchen. Kept out of state.tsx so it can be tested without a browser.
 */
import { db } from '../db/db'
import type { Household } from '../types'

export interface HouseholdRead {
  /** Null when there is no household id, or no row under it. */
  household: Household | null
}

/** The household under this id, or undefined while the id itself isn't known yet. */
export async function readHousehold(id: string | null | undefined): Promise<HouseholdRead | undefined> {
  if (id === undefined) return undefined
  return { household: (id && (await db.households.get(id))) || null }
}

/**
 * `ready: false` is the empty screen; ready with no household is the welcome one.
 *
 * `read` is the last read that finished, which may be of the id before this one.
 * That is on purpose: only the first read has nothing to show meanwhile. After
 * it, the screen that is up stays up until the new kitchen is in, so finishing
 * the welcome screen or joining a partner's kitchen moves straight to it.
 */
export function opening(
  id: string | null | undefined,
  read: HouseholdRead | undefined,
  /** The photos chosen on this phone are in, so no dish shows another photo first. */
  photosRead: boolean,
): { ready: boolean; household: Household | null } {
  // Nothing to wait for: a new user gets the welcome screen right away.
  if (id === null) return { ready: true, household: null }
  if (id === undefined || !read || !photosRead) return { ready: false, household: null }
  return { ready: true, household: read.household }
}
