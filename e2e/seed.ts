import type { Page } from '@playwright/test'

/**
 * Seeds a set-up program straight into IndexedDB (no onboarding UI), so specs only
 * depend on the pages they test. `players` adds a small varsity roster (one long name).
 */
export async function seed(page: Page, opts: { players?: boolean } = {}) {
  await page.goto('/welcome')
  await page.waitForFunction(() => indexedDB.databases().then((d) => d.some((x) => x.name === 'gridiron')))
  await page.evaluate(async ({ players }) => {
    const db: IDBDatabase = await new Promise((res, rej) => { const r = indexedDB.open('gridiron'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
    const put = (store: string, rows: object[]) => new Promise<void>((res, rej) => {
      const tx = db.transaction(store, 'readwrite')
      for (const row of rows) tx.objectStore(store).put(row)
      tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error)
    })
    await put('team', [{ id: 'team', school: 'Riverside High School', mascot: 'Hawks', levels: ['varsity'], colors: ['#7a0019', '#ffc72c'], mode: 'light',
      offense: 'spread', defense: '43', terminology: 'numbers', coachName: 'Dan Kowalski', coachRole: 'head', goals: [], createdAt: Date.now() }])
    if (players) {
      const rows = [
        [2, 'Marcus', 'Hill', ['QB']], [7, 'Noah', 'Price', ['QB', 'SS']], [12, 'Christopher', 'Montgomery-Abernathy', ['QB', 'WR']],
        [4, 'Tyler', 'Smith', ['RB', 'LB']], [21, 'Devin', 'Young', ['RB', 'CB']], [50, 'Carter', 'Bell', ['C', 'DT']],
        [55, 'Dre', 'Jones', ['OL', 'DE']], [62, 'Jack', 'Murphy', ['OL']], [75, 'Henry', 'Perry', ['OL', 'DT']], [1, 'Jaylen', 'Brooks', ['WR', 'CB']],
      ] as const
      await put('players', rows.map(([number, first, last, positions], i) => ({ id: `p${i}`, number, first, last, positions: [...positions], level: 'varsity', status: i === 3 ? 'limited' : 'active', grade: 11 })))
    }
    db.close()
  }, { players: !!opts.players })
}
