/**
 * Standalone dev harness for the playbook (served at /lab/playbook.html).
 * Not part of the app shell; the lead wires PlaybookPage into the router.
 *   ?colors=%237a0019,%23ffc72c&mode=dark   team theme
 *   ?reset=1                                  wipe + reseed demo plays
 *   ?pdf=wristband|callsheet                  render the export PDF with pdf.js (for screenshots)
 */
import '@fontsource-variable/archivo/wdth.css'
import '@fontsource/graduate'
import '../index.css'
import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router'
import { db, uid } from '../data/db'
import { applyTheme, buildTeamTheme } from '../theme/teamTheme'
import { DEFENSE_FRONTS, OFFENSE_FORMATIONS, starterPlays } from './formations'
import type { Play, PlayPlayer, Vec } from './model'
import PlaybookPage from './PlaybookPage'

const q = new URLSearchParams(location.search)
applyTheme(buildTeamTheme((q.get('colors') ?? '#7a0019,#ffc72c').split(','), (q.get('mode') as 'light' | 'dark') ?? 'light'))

const v = (...pts: [number, number][]): Vec[] => pts.map(([x, y]) => ({ x, y }))

function demoPlays(): Play[] {
  const now = Date.now()
  const mk = (p: Omit<Play, 'id' | 'createdAt' | 'updatedAt'>, i: number): Play => ({ ...p, id: uid(), createdAt: now + i, updatedAt: now + i })
  const set = (players: PlayPlayer[], id: string, actions: PlayPlayer['actions']) => { const pl = players.find((x) => x.id === id); if (pl) pl.actions = actions }
  const out: Omit<Play, 'id' | 'createdAt' | 'updatedAt'>[] = [...starterPlays('spread', '43')]

  // Gun Doubles Mesh
  const mesh = OFFENSE_FORMATIONS['Gun Doubles']()
  for (const id of ['LT', 'LG', 'C', 'RG', 'RT']) { const pl = mesh.find((x) => x.id === id)!; pl.actions = [{ kind: 'block', path: v([pl.at.x, -2]) }] }
  set(mesh, 'QB', [{ kind: 'pass', path: v([0, -7]) }])
  set(mesh, 'X', [{ kind: 'route', path: v([-20, 12], [-24, 16]), style: 'sharp' }])
  set(mesh, 'H', [{ kind: 'route', path: v([-10, 2], [8, 4]), style: 'curve' }])
  set(mesh, 'Y', [{ kind: 'route', path: v([10, 3], [-8, 5]), style: 'curve' }])
  set(mesh, 'Z', [{ kind: 'route', path: v([20, 10], [14, 14]) }])
  set(mesh, 'RB', [{ kind: 'route', path: v([5, -4], [10, -1]), style: 'curve' }])
  out.push({ name: 'Gun Doubles Mesh', side: 'O', formation: 'Gun Doubles', concept: 'Mesh', type: 'pass', tags: ['3rd down', 'quick'], callNumber: 21, players: mesh,
    ballPath: [{ from: 'C', to: 'QB', t: 0, kind: 'snap' }, { from: 'QB', to: 'H', t: 1.7, kind: 'pass' }] })

  // I Right Power with Z motion
  const power = OFFENSE_FORMATIONS['I Right']()
  set(power, 'LT', [{ kind: 'block', path: v([-5, 0.6]) }])
  set(power, 'LG', [{ kind: 'block', path: v([-1.5, -2], [3.5, -1.5], [5.5, 1.2]), style: 'curve' }])
  set(power, 'C', [{ kind: 'block', path: v([-1.8, 0.8]) }])
  set(power, 'RG', [{ kind: 'block', path: v([0.8, 0.8]) }])
  set(power, 'RT', [{ kind: 'block', path: v([3, 0.8]) }])
  set(power, 'Y', [{ kind: 'block', path: v([5.8, 0.8]) }])
  set(power, 'FB', [{ kind: 'block', path: v([4, -2], [7.5, 0.3]), style: 'curve' }])
  set(power, 'QB', [{ kind: 'handoff', path: v([-0.8, -3]) }])
  set(power, 'RB', [{ kind: 'run', path: v([1.2, -4], [4.6, 0], [6, 9]), style: 'curve', t0: 0.3 }])
  set(power, 'Z', [{ kind: 'motion', path: v([9, -1.5]) }, { kind: 'block', path: v([11, 5]) }])
  set(power, 'X', [{ kind: 'route', path: v([-18, 10], [-14, 18]) }])
  out.push({ name: 'I Rt Z Short 26 Power', side: 'O', formation: 'I Right', concept: 'Power', type: 'run', tags: ['base', 'run', 'short yardage'], callNumber: 26, players: power,
    ballPath: [{ from: 'C', to: 'QB', t: 0, kind: 'snap' }, { from: 'QB', to: 'RB', t: 0.9, kind: 'handoff' }] })

  // Jet sweep
  const jet = OFFENSE_FORMATIONS['Gun Trips Rt']()
  for (const id of ['LT', 'LG', 'C', 'RG', 'RT']) { const pl = jet.find((x) => x.id === id)!; pl.actions = [{ kind: 'block', path: v([pl.at.x - 1.2, 1]) }] }
  set(jet, 'X', [{ kind: 'motion', path: v([-3, -1.5]) }, { kind: 'run', path: v([10, -1.5], [17, 6], [18, 16]), style: 'curve' }])
  set(jet, 'Y', [{ kind: 'block', path: v([9, 3]) }])
  set(jet, 'H', [{ kind: 'block', path: v([15, 6]) }])
  set(jet, 'Z', [{ kind: 'block', path: v([20, 7]) }])
  set(jet, 'RB', [{ kind: 'run', path: v([-4, -3], [-8, 2]), style: 'curve' }])
  out.push({ name: 'Trips Rt Jet Sweep', side: 'O', formation: 'Gun Trips Rt', concept: 'Jet', type: 'run', tags: ['perimeter', 'motion'], callNumber: 34, players: jet,
    ballPath: [{ from: 'C', to: 'QB', t: 0, kind: 'snap' }, { from: 'QB', to: 'X', t: 0.35, kind: 'handoff' }] })

  // 4-2-5 Cover 2 man
  const c2 = DEFENSE_FRONTS['4-2-5']()
  for (const pl of c2) {
    if (['DE', 'DT'].includes(pl.pos)) pl.actions = [{ kind: 'blitz', path: v([pl.at.x * 0.8, -3]) }]
  }
  set(c2, 'FS', [{ kind: 'zone', path: v([-10, 17]), label: 'deep 1/2' }])
  set(c2, 'SS', [{ kind: 'zone', path: v([10, 17]), label: 'deep 1/2' }])
  set(c2, 'MLB', [{ kind: 'blitz', path: v([-1, 1], [-1.1, -3]) }])
  set(c2, 'WLB', [{ kind: 'zone', path: v([3, 8]), label: 'hook' }])
  out.push({ name: 'Cover 2 Mike Fire', side: 'D', formation: '4-2-5', concept: 'Cover 2', type: 'pressure', tags: ['pressure', '3rd down'], callNumber: 7, players: c2 })

  for (const [name, n] of [['Gun Doubles Stick', 22], ['Pistol Ace Counter', 28], ['Empty Trey Snag', 41], ['Wing T Rt Buck Sweep', 12], ['Double Wing Wedge', 14], ['Gun Trips Rt Bubble', 30]] as const) {
    const f = Object.keys(OFFENSE_FORMATIONS).find((k) => name.startsWith(k)) ?? 'Gun Doubles'
    out.push({ name, side: 'O', formation: f, concept: name.split(' ').slice(-1)[0], type: 'pass', tags: ['install'], callNumber: n, players: OFFENSE_FORMATIONS[f]() })
  }
  return out.map(mk)
}

let seeding: Promise<void> | null = null
function seed() {
  seeding ??= (async () => {
    if (q.get('reset')) await db.plays.clear()
    if ((await db.plays.count()) === 0) await db.plays.bulkPut(demoPlays())
  })()
  return seeding
}

function PdfPreview({ kind }: { kind: string }) {
  const [pages, setPages] = useState<string[]>([])
  useEffect(() => {
    void (async () => {
      await seed()
      const plays = await db.plays.toArray()
      const ex = await import('./export')
      const { WRISTBAND_PRESETS } = await import('./layout')
      const size = WRISTBAND_PRESETS.find((s) => s.id === (q.get('size') ?? '3x5')) ?? WRISTBAND_PRESETS[0]
      const blob = kind === 'callsheet' ? await ex.callSheetPdf(plays.filter((p) => p.side === 'O'), { cols: 3, rows: 2 }) : await ex.wristbandPdf(plays, { size, copies: 2 })
      const pdfjs = await import('pdfjs-dist')
      pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString()
      const doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise
      const urls: string[] = []
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i)
        const vp = page.getViewport({ scale: 2 })
        const canvas = document.createElement('canvas')
        canvas.width = vp.width
        canvas.height = vp.height
        await page.render({ canvas, viewport: vp }).promise
        urls.push(canvas.toDataURL('image/png'))
      }
      setPages(urls)
    })()
  }, [kind])
  return (
    <div className="flex flex-col items-center gap-6 bg-surface-2 p-6" data-testid="pdf-preview" data-pages={pages.length}>
      {pages.map((u, i) => <img key={i} src={u} alt={`PDF page ${i + 1}`} className="w-[816px] max-w-full bg-white shadow-xl" data-page={i + 1} />)}
    </div>
  )
}

// PlaybookPage keeps the open play in the URL, so it needs a router even here.
const router = createBrowserRouter([{ path: '*', element: <PlaybookPage /> }])

function Harness() {
  const [ready, setReady] = useState(false)
  useEffect(() => { void seed().then(() => setReady(true)) }, [])
  const pdf = q.get('pdf')
  if (pdf) return <PdfPreview kind={pdf} />
  return ready ? <RouterProvider router={router} /> : null
}

createRoot(document.getElementById('root')!).render(<StrictMode><Harness /></StrictMode>)
