import { db } from './db'

/** sessionStorage key for the in-progress onboarding draft. */
export const ONBOARDING_DRAFT_KEY = 'gridiron.onboarding'

/** Erase everything this app keeps on the device: every table, stored film, and any onboarding draft. */
export async function eraseLocalData() {
  await db.transaction('rw', db.tables, async () => { await Promise.all(db.tables.map((t) => t.clear())) })
  try {
    const root = await navigator.storage?.getDirectory?.()
    await root?.removeEntry('film', { recursive: true })
  } catch { /* no OPFS, or nothing stored there */ }
  try { sessionStorage.removeItem(ONBOARDING_DRAFT_KEY) } catch { /* storage blocked */ }
}
