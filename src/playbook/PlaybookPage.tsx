import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import { Copy, Download, Ellipsis, FlipHorizontal2, Plus, Search, Trash2, X } from 'lucide-react'
import { memo, useEffect, useMemo, useState, type ReactNode } from 'react'
import { db, uid } from '../data/db'
import { Button, Chip, inputCls, spring } from '../ui/kit'
import { DEFENSE_FRONTS, OFFENSE_FORMATIONS, starterPlays } from './formations'
import { mirrorPlay } from './geometry'
import { WRISTBAND_PRESETS, assignCallNumbers, paginate } from './layout'
import type { Play, Side } from './model'
import { PlayDiagram } from './PlayDiagram'
import { PlayEditor } from './PlayEditor'
import {
  BLANK, EMPTY_FILTER, allFormations, allTags, deletePlay, duplicatePlay, filterPlays, formationPlayers, formationsFor, newPlay, savePlay, usePlays,
  type PlayFilter,
} from './plays'

const SIDES: { id: Side | 'all'; label: string }[] = [
  { id: 'all', label: 'All' }, { id: 'O', label: 'Offense' }, { id: 'D', label: 'Defense' }, { id: 'ST', label: 'Special Teams' },
]

/** Playbook route: filterable grid of play cards, opens the editor in place. */
export default function PlaybookPage() {
  const plays = usePlays()
  const [filter, setFilter] = useState<PlayFilter>(EMPTY_FILTER)
  const [editing, setEditing] = useState<Play | null>(null)
  const [sheet, setSheet] = useState<'new' | 'export' | null>(null)
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null)

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 5000)
    return () => clearTimeout(t)
  }, [toast])

  const list = useMemo(() => filterPlays(plays ?? [], filter), [plays, filter])
  const tags = useMemo(() => allTags(plays ?? []), [plays])
  const formations = useMemo(() => allFormations((plays ?? []).filter((p) => filter.side === 'all' || p.side === filter.side)), [plays, filter.side])

  const remove = async (p: Play) => {
    await deletePlay(p.id)
    if (editing?.id === p.id) setEditing(null)
    setToast({ text: `Deleted “${p.name}”`, undo: () => void savePlay(p) })
  }
  const duplicate = async (p: Play, flip = false) => {
    let copy = duplicatePlay(p, plays ?? [], Date.now(), flip ? '' : ' (copy)')
    if (flip) copy = { ...mirrorPlay(copy), id: copy.id }
    await savePlay(copy)
    setToast({ text: flip ? `Flipped copy: “${copy.name}”` : `Duplicated as #${copy.callNumber}` })
  }
  const create = async (side: Side, formation: string) => {
    const p = newPlay(side, formation, plays ?? [])
    await savePlay(p)
    setSheet(null)
    setEditing(p)
  }
  const seed = async () => {
    const now = Date.now()
    await db.plays.bulkPut(starterPlays('spread', '43').map((p, i) => ({ ...p, id: uid(), createdAt: now + i, updatedAt: now + i })))
  }

  if (editing) {
    return (
      <PlayEditor key={editing.id} play={editing} onClose={() => setEditing(null)}
        onDelete={() => { const p = plays?.find((x) => x.id === editing.id) ?? editing; void remove(p) }} />
    )
  }

  return (
    <div className="min-h-full bg-bg text-ink" data-testid="playbook">
      <div className="mx-auto max-w-7xl px-4 pb-24 pt-6 sm:px-6">
        {/* header */}
        <div className="flex flex-wrap items-end gap-3">
          <div className="mr-auto">
            <h1 className="font-display text-5xl font-bold uppercase leading-none tracking-wide">Playbook</h1>
            <p className="mt-1 text-sm text-muted">{plays ? `${plays.length} play${plays.length === 1 ? '' : 's'}` : 'Loading…'}{list.length !== (plays?.length ?? 0) ? ` · ${list.length} shown` : ''}</p>
          </div>
          <Button variant="soft" onClick={() => setSheet('export')} disabled={!list.length}><Download className="size-5" />Export</Button>
          <Button onClick={() => setSheet('new')} data-testid="new-play"><Plus className="size-5" />New play</Button>
        </div>

        {/* filters */}
        <div className="mt-6 flex flex-col gap-3 lg:flex-row lg:items-center">
          <Segmented value={filter.side} options={SIDES} onChange={(side) => setFilter((f) => ({ ...f, side, formation: 'all' }))} />
          <label className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 size-5 -translate-y-1/2 text-muted" />
            <input type="search" value={filter.q} onChange={(e) => setFilter((f) => ({ ...f, q: e.target.value }))} placeholder="Search plays, concepts, tags, call #"
              className={`${inputCls} pl-11`} aria-label="Search plays" />
          </label>
          <select value={filter.formation} onChange={(e) => setFilter((f) => ({ ...f, formation: e.target.value }))} aria-label="Formation filter"
            className={`${inputCls} appearance-none lg:w-56`}>
            <option value="all">All formations</option>
            {formations.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
        </div>
        {tags.length > 0 && (
          <div className="-mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0" aria-label="Tag filter">
            <Chip on={filter.tag === 'all'} onClick={() => setFilter((f) => ({ ...f, tag: 'all' }))}>All tags</Chip>
            {tags.map((t) => <Chip key={t} on={filter.tag === t} onClick={() => setFilter((f) => ({ ...f, tag: f.tag === t ? 'all' : t }))}>#{t}</Chip>)}
          </div>
        )}

        {/* grid */}
        {plays && plays.length === 0 ? (
          <Empty onNew={() => setSheet('new')} onSeed={seed} />
        ) : (
          <LayoutGroup>
            <motion.ul layout className="mt-6 grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-4" data-testid="play-grid">
              <AnimatePresence mode="popLayout" initial={false}>
                {list.map((p) => (
                  <motion.li key={p.id} layout transition={spring} initial={{ opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.94 }}>
                    <PlayCard play={p} onOpen={() => setEditing(p)} onDuplicate={() => duplicate(p)} onFlip={() => duplicate(p, true)} onDelete={() => remove(p)} />
                  </motion.li>
                ))}
              </AnimatePresence>
            </motion.ul>
            {plays && list.length === 0 && (
              <motion.p layout className="mt-16 text-center text-muted">No plays match. <button type="button" className="min-h-11 font-semibold text-primary-text underline" onClick={() => setFilter(EMPTY_FILTER)}>Clear filters</button></motion.p>
            )}
          </LayoutGroup>
        )}
      </div>

      <AnimatePresence>
        {sheet === 'new' && <NewPlaySheet defaultSide={filter.side === 'all' ? 'O' : filter.side} onClose={() => setSheet(null)} onCreate={create} />}
        {sheet === 'export' && <ExportSheet plays={list} onClose={() => setSheet(null)} />}
      </AnimatePresence>

      <AnimatePresence>
        {toast && (
          <motion.div role="status" initial={{ y: 24, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 24, opacity: 0 }} transition={spring}
            className="fixed inset-x-0 bottom-5 z-50 mx-auto flex w-fit max-w-[92vw] items-center gap-3 rounded-2xl bg-ink py-1.5 pl-5 pr-1.5 text-sm font-semibold text-bg shadow-xl">
            {toast.text}
            {toast.undo && <button type="button" className="min-h-10 rounded-xl px-3 font-bold underline" onClick={() => { toast.undo?.(); setToast(null) }}>Undo</button>}
            {!toast.undo && <span className="w-2" />}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

export { PlayEditor }

// ---------------------------------------------------------------- pieces

function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" className="flex shrink-0 gap-1 overflow-x-auto rounded-2xl border border-line bg-surface p-1">
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} onClick={() => onChange(o.id)}
          className="relative min-h-10 shrink-0 rounded-xl px-4 text-sm font-semibold">
          {value === o.id && <motion.span layoutId={`seg-${options.map((x) => x.id).join('')}`} transition={spring} className="absolute inset-0 rounded-xl bg-primary" />}
          <span className={`relative ${value === o.id ? 'text-on-primary' : 'text-ink'}`}>{o.label}</span>
        </button>
      ))}
    </div>
  )
}

const SIDE_LABEL: Record<Side, string> = { O: 'OFF', D: 'DEF', ST: 'ST' }

const PlayCard = memo(function PlayCard({ play, onOpen, onDuplicate, onFlip, onDelete }: {
  play: Play; onOpen: () => void; onDuplicate: () => void; onFlip: () => void; onDelete: () => void
}) {
  const [menu, setMenu] = useState(false)
  return (
    <div className="group relative overflow-hidden rounded-2xl border border-line bg-surface shadow-[0_1px_2px_rgb(0_0_0/.04),0_8px_24px_-12px_rgb(0_0_0/.12)] transition-shadow hover:shadow-[0_1px_2px_rgb(0_0_0/.06),0_14px_30px_-12px_rgb(0_0_0/.2)]">
      <motion.button type="button" onClick={onOpen} whileTap={{ scale: 0.985 }} transition={spring} className="block w-full text-left" aria-label={`Open ${play.name}`}>
        <div className="aspect-[16/10] w-full border-b border-line bg-surface-2">
          <PlayDiagram play={play} view="fit" aspect={1.6} weight={1.45} labels className="size-full" aria-hidden="true" />
        </div>
        <div className="flex gap-3 p-3.5 pr-12">
          {play.callNumber !== undefined && (
            <span className="font-display grid h-10 min-w-10 shrink-0 place-items-center rounded-xl bg-primary px-2 text-2xl font-bold text-on-primary">{play.callNumber}</span>
          )}
          <div className="min-w-0">
            <h3 className="line-clamp-2 font-semibold leading-snug">{play.name}</h3>
            <p className="mt-0.5 truncate text-sm text-muted">
              <span className="font-semibold">{SIDE_LABEL[play.side]}</span>{play.formation ? ` · ${play.formation}` : ''}{play.concept ? ` · ${play.concept}` : ''}
            </p>
            {play.tags.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {play.tags.slice(0, 4).map((t) => <span key={t} className="rounded-full bg-primary-soft px-2 py-0.5 text-xs font-semibold text-on-primary-soft">#{t}</span>)}
              </div>
            )}
          </div>
        </div>
      </motion.button>
      <button type="button" aria-label={`More actions for ${play.name}`} aria-expanded={menu} onClick={() => setMenu((m) => !m)}
        className="absolute bottom-2.5 right-1.5 grid size-11 place-items-center rounded-xl text-muted hover:bg-surface-2">
        <Ellipsis className="size-5" />
      </button>
      <AnimatePresence>
        {menu && (
          <>
            <button type="button" aria-label="Close menu" className="fixed inset-0 z-10 cursor-default" onClick={() => setMenu(false)} />
            <motion.div initial={{ opacity: 0, y: 6, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 6, scale: 0.97 }} transition={spring}
              className="absolute bottom-14 right-2 z-20 w-48 overflow-hidden rounded-2xl border border-line bg-surface p-1 shadow-xl" role="menu">
              <MenuItem onClick={() => { setMenu(false); onDuplicate() }} icon={<Copy className="size-4" />}>Duplicate</MenuItem>
              <MenuItem onClick={() => { setMenu(false); onFlip() }} icon={<FlipHorizontal2 className="size-4" />}>Flipped copy</MenuItem>
              <MenuItem onClick={() => { setMenu(false); onDelete() }} icon={<Trash2 className="size-4" />} danger>Delete</MenuItem>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  )
})

function MenuItem({ children, icon, onClick, danger }: { children: ReactNode; icon: ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button type="button" role="menuitem" onClick={onClick}
      className={`flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 text-left text-sm font-semibold hover:bg-surface-2 ${danger ? 'text-secondary-text' : ''}`}>
      {icon}{children}
    </button>
  )
}

function Empty({ onNew, onSeed }: { onNew: () => void; onSeed: () => void }) {
  return (
    <motion.div layout className="mt-10 rounded-3xl border border-dashed border-line bg-surface p-10 text-center">
      <svg viewBox="0 0 120 60" className="mx-auto h-20 text-muted" aria-hidden="true">
        <g fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="30" cy="44" r="7" /><circle cx="60" cy="44" r="7" /><rect x="83" y="37" width="14" height="14" rx="1" />
          <path d="M30 37V18l14-8" /><path d="M48 9l-5 5" /><path d="M60 37V24" /><path d="M54 22h12" />
        </g>
      </svg>
      <h2 className="font-display mt-3 text-3xl font-bold uppercase">Draw your first play</h2>
      <p className="mx-auto mt-1 max-w-md text-muted">Start from a formation, drag routes and blocks with your finger or Apple Pencil, then print wristbands.</p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Button onClick={onNew}><Plus className="size-5" />New play</Button>
        <Button variant="soft" onClick={onSeed}>Add starter plays</Button>
      </div>
    </motion.div>
  )
}

function Sheet({ title, onClose, children, wide, footer }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; footer?: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <motion.div className="fixed inset-0 z-40 flex items-end justify-center sm:items-center sm:p-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <button type="button" aria-label="Close" className="absolute inset-0 cursor-default bg-ink/40" onClick={onClose} />
      <motion.div role="dialog" aria-modal="true" aria-label={title} initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }} transition={spring}
        className={`relative flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-3xl border border-line bg-surface shadow-2xl sm:rounded-3xl ${wide ? 'sm:max-w-4xl' : 'sm:max-w-xl'}`}>
        <div className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 className="font-display text-2xl font-bold uppercase">{title}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="grid size-11 place-items-center rounded-xl hover:bg-surface-2"><X className="size-5" /></button>
        </div>
        <div className="overflow-y-auto p-5">{children}</div>
        {footer && <div className="border-t border-line p-4">{footer}</div>}
      </motion.div>
    </motion.div>
  )
}

function NewPlaySheet({ defaultSide, onClose, onCreate }: { defaultSide: Side; onClose: () => void; onCreate: (s: Side, f: string) => void }) {
  const [side, setSide] = useState<Side>(defaultSide)
  const options = formationsFor(side)
  return (
    <Sheet title="New play" onClose={onClose} wide>
      <Segmented value={side} options={SIDES.filter((s) => s.id !== 'all') as { id: Side; label: string }[]} onChange={setSide} />
      <p className="mb-3 mt-4 text-sm text-muted">Pick a starting {side === 'D' ? 'front' : 'formation'}. You can move anyone afterwards.</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {options.map((f) => {
          const players = formationPlayers(side, f)
          return (
            <motion.button key={`${side}-${f}`} type="button" layout whileTap={{ scale: 0.97 }} transition={spring} onClick={() => onCreate(side, f)}
              data-formation={f}
              className="overflow-hidden rounded-2xl border border-line bg-surface text-left transition-colors hover:border-primary-ui focus-visible:border-primary-ui">
              <div className="aspect-[16/9] bg-surface-2">
                {f === BLANK && players.length === 0
                  ? <div className="grid size-full place-items-center text-muted"><Plus className="size-8" /></div>
                  : <PlayDiagram play={{ players, side }} view="fit" aspect={16 / 9} weight={1.4} className="size-full" aria-hidden="true" />}
              </div>
              <div className="px-3 py-2.5 text-sm font-semibold">{f === BLANK ? 'Blank field' : f}</div>
            </motion.button>
          )
        })}
      </div>
      {side !== 'ST' && (
        <p className="mt-4 text-xs text-muted">{side === 'O' ? Object.keys(OFFENSE_FORMATIONS).length : Object.keys(DEFENSE_FRONTS).length} built-in looks. Save a play as your own base to reuse custom formations.</p>
      )}
    </Sheet>
  )
}

function ExportSheet({ plays, onClose }: { plays: Play[]; onClose: () => void }) {
  const [kind, setKind] = useState<'callsheet' | 'wristband'>('wristband')
  const [layout, setLayout] = useState<'6' | '12'>('6')
  const [sizeId, setSizeId] = useState(WRISTBAND_PRESETS[0].id)
  const [copies, setCopies] = useState(3)
  const [diagrams, setDiagrams] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const size = WRISTBAND_PRESETS.find((s) => s.id === sizeId)!
  const cards = paginate(assignCallNumbers(plays), size.cols * size.rows)

  const go = async () => {
    setBusy(true)
    setErr(null)
    try {
      const ex = await import('./export')
      if (kind === 'callsheet') {
        const [cols, rows] = layout === '6' ? [3, 2] : [4, 3]
        ex.downloadBlob(await ex.callSheetPdf(plays, { cols, rows }), 'call-sheet.pdf')
      } else {
        ex.downloadBlob(await ex.wristbandPdf(plays, { size, copies, diagrams, coachSheet: true }), `wristband-${size.id}.pdf`)
      }
    } catch (e) {
      console.error(e)
      setErr('Could not build the PDF. Try fewer plays or reload.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet title="Export" onClose={onClose} footer={
      <Button className="w-full" onClick={go} disabled={busy || !plays.length} data-testid="download-pdf">
        <Download className="size-5" />{busy ? 'Building PDF…' : 'Download PDF'}
      </Button>
    }>
      <Segmented value={kind} options={[{ id: 'wristband', label: 'QB wristband' }, { id: 'callsheet', label: 'Call sheet' }]} onChange={setKind} />
      <p className="mt-3 text-sm text-muted">{plays.length} play{plays.length === 1 ? '' : 's'} from the current filter, in call-number order.</p>
      {kind === 'wristband' ? (
        <div className="mt-4 space-y-4">
          <div>
            <div className="mb-1.5 text-sm font-semibold">Window size</div>
            <div className="flex flex-wrap gap-2">
              {WRISTBAND_PRESETS.map((s) => <Chip key={s.id} on={s.id === sizeId} onClick={() => setSizeId(s.id)}>{s.label}</Chip>)}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <div>
              <div className="mb-1.5 text-sm font-semibold">Copies of each card</div>
              <div className="flex gap-2">{[1, 2, 3, 4].map((n) => <Chip key={n} on={copies === n} onClick={() => setCopies(n)}>{n}</Chip>)}</div>
            </div>
            <div>
              <div className="mb-1.5 text-sm font-semibold">Cells show</div>
              <div className="flex gap-2">
                <Chip on={!diagrams} onClick={() => setDiagrams(false)}>Calls</Chip>
                <Chip on={diagrams} onClick={() => setDiagrams(true)}>Mini diagrams</Chip>
              </div>
            </div>
          </div>
          <WristbandPreview cards={cards} cols={size.cols} rows={size.rows} aspect={size.widthIn / size.heightIn} />
          <p className="text-xs text-muted">{cards.length} card{cards.length === 1 ? '' : 's'} · {copies} cop{copies === 1 ? 'y' : 'ies'} each, with crop marks. A matching coach sheet with full diagrams is added at the end.</p>
        </div>
      ) : (
        <div className="mt-4">
          <div className="mb-1.5 text-sm font-semibold">Diagrams per page (landscape)</div>
          <div className="flex gap-2">
            <Chip on={layout === '6'} onClick={() => setLayout('6')}>6 · large</Chip>
            <Chip on={layout === '12'} onClick={() => setLayout('12')}>12 · compact</Chip>
          </div>
        </div>
      )}
      {err && <p className="mt-3 text-sm font-semibold text-secondary-text">{err}</p>}
    </Sheet>
  )
}

function WristbandPreview({ cards, cols, rows, aspect }: { cards: { play: Play; n: number }[][]; cols: number; rows: number; aspect: number }) {
  const first = cards[0] ?? []
  return (
    <div className="rounded-2xl bg-surface-2 p-4">
      <div className="mx-auto grid max-w-md overflow-hidden rounded-md border-2 border-ink bg-surface" style={{ aspectRatio: aspect, gridTemplateColumns: `repeat(${cols}, 1fr)`, gridTemplateRows: `repeat(${rows}, 1fr)` }}>
        {Array.from({ length: cols * rows }, (_, i) => {
          const it = first[i]
          const row = Math.floor(i / cols)
          return (
            <div key={i} className={`flex min-w-0 items-center gap-1 border-line px-1 ${i % cols ? 'border-l-2 border-l-ink' : ''} ${row ? 'border-t' : ''} ${row % 2 ? 'bg-surface-2' : ''}`}>
              {it && <><span className="font-display text-sm font-bold tabular-nums">{it.n}</span><span className="truncate text-[9px] font-semibold leading-tight">{it.play.name}</span></>}
            </div>
          )
        })}
      </div>
    </div>
  )
}
