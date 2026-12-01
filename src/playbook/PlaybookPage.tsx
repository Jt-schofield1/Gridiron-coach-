import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import { Copy, Download, Ellipsis, FlipHorizontal2, Plus, Search, Trash2, X } from 'lucide-react'
import { memo, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import { db, uid } from '../data/db'
import { Button, Chip, Group, HashRule, Jersey, Segmented, Slab, Wipe, inputCls, spring } from '../ui/kit'
import { starterPlays } from './formations'
import { mirrorPlay } from './geometry'
import { WRISTBAND_PRESETS, assignCallNumbers, paginate } from './layout'
import type { Play, Side } from './model'
import { PlayDiagram } from './PlayDiagram'
import { PlayEditor } from './PlayEditor'
import { useRole } from '../sync/useRole'
import { SIDE_LABEL, writableSides } from '../sync/roles'
import {
  BLANK, EMPTY_FILTER, allFormations, allTags, deletePlay, duplicatePlay, filterPlays, formationPlayers, formationsFor, newPlay, savePlay, usePlays,
  type PlayFilter,
} from './plays'

const SIDES: { id: Side | 'all'; label: string }[] = [
  { id: 'all', label: 'All' }, { id: 'O', label: 'Offense' }, { id: 'D', label: 'Defense' }, { id: 'ST', label: 'Special teams' },
]
const SIDE_NAME: Record<Side, string> = { O: 'Offense', D: 'Defense', ST: 'Special teams' }

/** Playbook route: filterable list (or wall) of plays; opens the editor in place. */
export default function PlaybookPage() {
  const plays = usePlays()
  const [filter, setFilter] = useState<PlayFilter>(EMPTY_FILTER)
  const [layout, setLayout] = useState<'list' | 'wall'>('list')
  // The open play lives in the URL (?play=<id>) so reload, Back and iPad swipe-back all work.
  const [params, setParams] = useSearchParams()
  const nav = useNavigate()
  const loc = useLocation()
  const openId = params.get('play')
  // The editor owns its copy while open, so it gets one snapshot per id (later Dexie echoes are ignored).
  // `fresh` covers a just-created play that the live query hasn't returned yet.
  const [fresh, setFresh] = useState<Play | null>(null)
  const [snap, setSnap] = useState<Play | null>(null)
  const editing = !openId ? null
    : snap?.id === openId ? snap
    : plays?.find((p) => p.id === openId) ?? (fresh?.id === openId ? fresh : null)
  if (editing && editing !== snap) setSnap(editing) // pin it (render-time state update, React's derived-state pattern)
  const setEditing = (p: Play | null) => {
    if (p) {
      setFresh(p)
      setParams((q) => { const n = new URLSearchParams(q); n.set('play', p.id); return n }, { state: { openedFromList: true } })
    } else if ((loc.state as { openedFromList?: boolean } | null)?.openedFromList) {
      nav(-1) // back to the list entry we came from, so Back after Close doesn't reopen the play
    } else {
      setParams((q) => { const n = new URLSearchParams(q); n.delete('play'); return n }, { replace: true })
    }
  }
  // A ?play= that doesn't exist (deleted elsewhere, stale link) falls back to the list.
  const missing = !!openId && !!plays && !editing
  useEffect(() => {
    if (missing) setParams((q) => { const n = new URLSearchParams(q); n.delete('play'); return n }, { replace: true })
  }, [missing, setParams])
  const [sheet, setSheet] = useState<'new' | 'export' | null>(null)
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null)
  // Coordinators edit their own side; players and support staff view only.
  const { role, can } = useRole()
  const sides = writableSides(role, 'play')
  const readOnlyReason = (side: Side) => role === 'player'
    ? 'Your coaches draw the plays.'
    : `Only the ${SIDE_LABEL[side].toLowerCase()} staff can change this play.`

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
    setToast({ text: `Deleted ${p.name}`, undo: () => void savePlay(p) })
  }
  const duplicate = async (p: Play, flip = false) => {
    let copy = duplicatePlay(p, plays ?? [], Date.now(), flip ? '' : ' (copy)')
    if (flip) copy = { ...mirrorPlay(copy), id: copy.id }
    await savePlay(copy)
    setToast({ text: flip ? `Flipped copy saved as ${copy.name}` : `Duplicated as call ${copy.callNumber}` })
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

  return (
    <>
      <Wipe k={editing?.id ?? 'book'} />
      {editing ? (
        <PlayEditor key={editing.id} play={editing} onClose={() => setEditing(null)}
          readOnly={!can('play', editing.side)} readOnlyReason={readOnlyReason(editing.side)}
          onDelete={can('play', editing.side) ? () => { const p = plays?.find((x) => x.id === editing.id) ?? editing; void remove(p) } : undefined} />
      ) : (
        <div className="min-h-full bg-bg text-ink" data-testid="playbook">
          <div className="mx-auto max-w-6xl px-5 pb-24 pt-6 md:px-10 md:pt-10">
            {/* header */}
            <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
              <div className="mr-auto">
                <h1 className="font-display text-6xl md:text-7xl">Playbook</h1>
                <p className="mt-2 flex items-baseline gap-2 text-muted">
                  <span className="font-jersey text-2xl text-ink">{plays?.length ?? 0}</span>
                  <span className="font-semibold">{plays?.length === 1 ? 'play' : 'plays'}</span>
                  {plays && list.length !== plays.length && <span>({list.length} shown)</span>}
                </p>
              </div>
              <Button variant="line" onClick={() => setSheet('export')} disabled={!list.length}><Download className="size-5" />Export</Button>
              {sides.length > 0 && <Slab onClick={() => setSheet('new')} data-testid="new-play"><Plus className="size-5" />New play</Slab>}
            </div>

            {/* filters */}
            <div className="mt-8 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
              <Segmented label="Side of the ball" value={filter.side} options={SIDES} onChange={(side) => setFilter((f) => ({ ...f, side, formation: 'all' }))} />
              <Segmented label="Layout" value={layout} options={[{ id: 'list', label: 'List' }, { id: 'wall', label: 'Wall' }]} onChange={setLayout} />
            </div>
            <div className="mt-4 flex flex-wrap items-end gap-x-6 gap-y-3">
              <label className="relative min-w-64 flex-1">
                <Search className="pointer-events-none absolute left-0.5 top-1/2 size-5 -translate-y-1/2 text-muted" />
                <input type="search" value={filter.q} onChange={(e) => setFilter((f) => ({ ...f, q: e.target.value }))} placeholder="Search name, concept, tag or call number"
                  className={`${inputCls} pl-8`} aria-label="Search plays" />
              </label>
              <div className="w-full sm:w-60">
                <select value={filter.formation} onChange={(e) => setFilter((f) => ({ ...f, formation: e.target.value }))} aria-label="Formation filter"
                  className={`${inputCls} cursor-pointer appearance-none`}>
                  <option value="all">Every formation</option>
                  {formations.map((f) => <option key={f} value={f}>{f}</option>)}
                </select>
              </div>
            </div>
            {tags.length > 0 && (
              <div className="-mx-5 mt-4 flex gap-3 overflow-x-auto px-6 py-1 md:mx-0 md:flex-wrap md:px-1" aria-label="Tag filter">
                {tags.map((t) => <Chip key={t} on={filter.tag === t} onClick={() => setFilter((f) => ({ ...f, tag: f.tag === t ? 'all' : t }))}>{t}</Chip>)}
              </div>
            )}

            {/* plays */}
            {plays && plays.length === 0 ? (
              <Empty onNew={sides.length ? () => setSheet('new') : undefined} onSeed={sides.length === 3 ? seed : undefined} />
            ) : (
              <LayoutGroup>
                <HashRule className="mt-6" />
                <motion.ul layout className={layout === 'wall' ? 'mt-4 grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-px bg-line' : ''} data-testid="play-grid">
                  <AnimatePresence mode="popLayout" initial={false}>
                    {list.map((p) => (
                      <motion.li key={p.id} layout transition={spring} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, x: -24 }}
                        className={layout === 'wall' ? 'bg-surface' : 'border-b border-line'}>
                        <PlayRow play={p} wall={layout === 'wall'} onOpen={() => setEditing(p)} editable={can('play', p.side)}
                          onDuplicate={() => duplicate(p)} onFlip={() => duplicate(p, true)} onDelete={() => remove(p)} />
                      </motion.li>
                    ))}
                  </AnimatePresence>
                </motion.ul>
                {plays && list.length === 0 && (
                  <motion.p layout className="mt-12 text-center text-muted">No plays match. <button type="button" className="min-h-11 font-semibold text-primary-text underline" onClick={() => setFilter(EMPTY_FILTER)}>Clear filters</button></motion.p>
                )}
              </LayoutGroup>
            )}
          </div>

          <AnimatePresence>
            {sheet === 'new' && <NewPlaySheet sides={sides} defaultSide={filter.side !== 'all' && sides.includes(filter.side) ? filter.side : sides[0]} onClose={() => setSheet(null)} onCreate={create} />}
            {sheet === 'export' && <ExportSheet plays={list} onClose={() => setSheet(null)} />}
          </AnimatePresence>
        </div>
      )}

      <AnimatePresence>
        {toast && (
          <motion.div role="status" initial={{ y: 24, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 24, opacity: 0 }} transition={spring}
            className="fixed inset-x-0 bottom-24 z-50 mx-auto flex w-fit max-w-[92vw] items-center gap-3 border-l-4 border-primary bg-ink py-1.5 pl-4 pr-1.5 font-semibold text-bg shadow-xl md:bottom-6">
            {toast.text}
            {toast.undo ? <button type="button" className="min-h-10 px-3 font-bold underline" onClick={() => { toast.undo?.(); setToast(null) }}>Undo</button> : <span className="w-2" />}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}

export { PlayEditor }

// ---------------------------------------------------------------- pieces

const PlayRow = memo(function PlayRow({ play, wall, editable, onOpen, onDuplicate, onFlip, onDelete }: {
  play: Play; wall: boolean; editable: boolean; onOpen: () => void; onDuplicate: () => void; onFlip: () => void; onDelete: () => void
}) {
  const [menu, setMenu] = useState(false)
  const meta = (
    <span className="flex flex-wrap gap-x-3 text-muted">
      <span className="font-semibold text-ink">{SIDE_NAME[play.side]}</span>
      {play.formation && <span>{play.formation}</span>}
      {play.concept && <span>{play.concept}</span>}
    </span>
  )
  return (
    <div className="group relative">
      <motion.button type="button" onClick={onOpen} whileTap={{ scale: 0.99 }} transition={spring} data-testid="open-play"
        className={wall ? 'block w-full text-left' : 'flex w-full items-center gap-4 py-3 pr-14 text-left md:gap-6'}>
        {wall ? (
          <>
            <div className="aspect-[16/10] w-full border-b border-line bg-surface-2">
              <PlayDiagram play={play} view="fit" aspect={1.6} weight={1.45} className="size-full" aria-hidden="true" />
            </div>
            <div className="flex items-start gap-3 p-3 pr-12">
              <Jersey n={play.callNumber} size="sm" />
              <div className="min-w-0">
                <h2 className="font-display line-clamp-2 text-2xl">{play.name}</h2>
                <div className="mt-1 text-sm">{meta}</div>
              </div>
            </div>
          </>
        ) : (
          <>
            <Jersey n={play.callNumber} />
            <div className="hidden aspect-[16/10] w-40 shrink-0 border border-line bg-surface-2 sm:block md:w-48">
              <PlayDiagram play={play} view="fit" aspect={1.6} weight={1.5} labels={false} className="size-full" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="font-display text-3xl transition-colors group-hover:text-primary-text">{play.name}</h2>
              <div className="mt-1">{meta}</div>
              {play.tags.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {play.tags.slice(0, 5).map((t) => <span key={t} className="bg-primary-soft px-2 py-0.5 text-sm font-semibold text-on-primary-soft">{t}</span>)}
                </div>
              )}
            </div>
          </>
        )}
      </motion.button>
      {editable && <button type="button" aria-label={`More actions for ${play.name}`} aria-expanded={menu} onClick={() => setMenu((m) => !m)}
        className={`absolute right-0 grid size-11 place-items-center text-muted hover:bg-surface-2 hover:text-ink ${wall ? 'bottom-2' : 'top-1/2 -translate-y-1/2'}`}>
        <Ellipsis className="size-5" />
      </button>}
      <AnimatePresence>
        {menu && (
          <>
            <button type="button" aria-label="Close menu" className="fixed inset-0 z-10 cursor-default" onClick={() => setMenu(false)} />
            <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={spring}
              className={`absolute right-1 z-20 w-52 border border-line border-t-4 border-t-primary bg-surface py-1 shadow-xl ${wall ? 'bottom-14' : 'top-[calc(50%+26px)]'}`} role="menu">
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
      className={`flex min-h-11 w-full items-center gap-3 px-4 text-left font-semibold hover:bg-surface-2 ${danger ? 'text-secondary-text' : ''}`}>
      {icon}{children}
    </button>
  )
}

function Empty({ onNew, onSeed }: { onNew?: () => void; onSeed?: () => void }) {
  return (
    <motion.div layout className="cut mt-10 border-t-4 border-primary bg-surface px-8 py-10">
      <svg viewBox="0 0 120 60" className="h-20 text-muted" aria-hidden="true">
        <g fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="30" cy="44" r="7" /><circle cx="60" cy="44" r="7" /><rect x="83" y="37" width="14" height="14" />
          <path d="M30 37V18l14-8" /><path d="M48 9l-5 5" /><path d="M60 37V24" /><path d="M54 22h12" />
        </g>
      </svg>
      {onNew ? <>
        <h2 className="font-display mt-4 text-5xl">Draw your first play</h2>
        <p className="mt-2 max-w-md text-muted">Start from a formation, drag routes and blocks with a finger or Apple Pencil, then print wristbands.</p>
        <div className="mt-6 flex flex-wrap items-center gap-4">
          <Slab onClick={onNew}><Plus className="size-5" />New play</Slab>
          {onSeed && <Button variant="line" onClick={onSeed}>Add starter plays</Button>}
        </div>
      </> : <>
        <h2 className="font-display mt-4 text-5xl">No plays yet</h2>
        <p className="mt-2 max-w-md text-muted">Plays your coaches draw show up here.</p>
      </>}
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
      <button type="button" aria-label="Close" className="absolute inset-0 cursor-default bg-ink/45" onClick={onClose} />
      <motion.div role="dialog" aria-modal="true" aria-label={title} initial={{ y: 48 }} animate={{ y: 0 }} exit={{ y: 48 }} transition={spring}
        className={`cut relative flex max-h-[92vh] w-full flex-col overflow-hidden border-t-4 border-primary bg-surface shadow-2xl ${wide ? 'sm:max-w-4xl' : 'sm:max-w-xl'}`}>
        <div className="flex items-center justify-between px-6 pb-2 pt-5">
          <h2 className="font-display text-4xl">{title}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="mr-4 grid size-11 place-items-center hover:bg-surface-2"><X className="size-5" /></button>
        </div>
        <div className="overflow-y-auto px-6 pb-6 pt-2">{children}</div>
        {footer && <div className="flex justify-end border-t border-line px-6 py-4">{footer}</div>}
      </motion.div>
    </motion.div>
  )
}

function NewPlaySheet({ sides, defaultSide, onClose, onCreate }: { sides: Side[]; defaultSide: Side; onClose: () => void; onCreate: (s: Side, f: string) => void }) {
  const [side, setSide] = useState<Side>(defaultSide)
  const options = formationsFor(side)
  return (
    <Sheet title="New play" onClose={onClose} wide>
      {sides.length > 1 && <Segmented label="Side of the ball" value={side} options={SIDES.filter((s) => s.id !== 'all' && sides.includes(s.id)) as { id: Side; label: string }[]} onChange={setSide} />}
      <p className="mb-4 mt-4 text-muted">Pick a starting {side === 'D' ? 'front' : 'formation'}. You can move anyone afterwards.</p>
      <div className="grid grid-cols-2 gap-px bg-line sm:grid-cols-3">
        {options.map((f) => {
          const players = formationPlayers(side, f)
          return (
            <motion.button key={`${side}-${f}`} type="button" layout whileTap={{ scale: 0.98 }} transition={spring} onClick={() => onCreate(side, f)}
              data-formation={f} className="group bg-surface text-left">
              <div className="aspect-[16/9] bg-surface-2">
                {f === BLANK && players.length === 0
                  ? <div className="grid size-full place-items-center text-muted"><Plus className="size-8" /></div>
                  : <PlayDiagram play={{ players, side }} view="fit" aspect={16 / 9} weight={1.4} className="size-full" aria-hidden="true" />}
              </div>
              <div className="font-display px-3 py-2.5 text-2xl transition-colors group-hover:text-primary-text">{f === BLANK ? 'Blank field' : f}</div>
            </motion.button>
          )
        })}
      </div>
    </Sheet>
  )
}

function ExportSheet({ plays, onClose }: { plays: Play[]; onClose: () => void }) {
  const [kind, setKind] = useState<'callsheet' | 'wristband'>('wristband')
  const [layout, setLayout] = useState<'6' | '12'>('6')
  const [sizeId, setSizeId] = useState(WRISTBAND_PRESETS[0].id)
  const [copies, setCopies] = useState('3')
  const [cells, setCells] = useState<'calls' | 'diagrams'>('calls')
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
        ex.downloadBlob(await ex.wristbandPdf(plays, { size, copies: Number(copies), diagrams: cells === 'diagrams', coachSheet: true }), `wristband-${size.id}.pdf`)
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
      <Slab onClick={go} disabled={busy || !plays.length} data-testid="download-pdf"><Download className="size-5" />{busy ? 'Building PDF' : 'Download PDF'}</Slab>
    }>
      <Segmented label="What to print" value={kind} options={[{ id: 'wristband', label: 'QB wristband' }, { id: 'callsheet', label: 'Call sheet' }]} onChange={setKind} />
      <p className="mt-3 text-muted">{plays.length} play{plays.length === 1 ? '' : 's'} from the current filter, in call-number order.</p>
      {kind === 'wristband' ? (
        <div className="mt-5 space-y-5">
          <Group label="Window size">
            <Segmented label="Window size" value={sizeId} options={WRISTBAND_PRESETS.map((s) => ({ id: s.id, label: s.label }))} onChange={setSizeId} />
          </Group>
          <div className="flex flex-wrap gap-x-8 gap-y-5">
            <Group label="Copies of each card">
              <Segmented label="Copies" value={copies} options={['1', '2', '3', '4'].map((n) => ({ id: n, label: n }))} onChange={setCopies} />
            </Group>
            <Group label="Each cell shows">
              <Segmented label="Cells show" value={cells} options={[{ id: 'calls', label: 'Call names' }, { id: 'diagrams', label: 'Mini diagrams' }]} onChange={setCells} />
            </Group>
          </div>
          <WristbandPreview cards={cards} cols={size.cols} rows={size.rows} aspect={size.widthIn / size.heightIn} />
          <p className="text-sm text-muted">{cards.length} card{cards.length === 1 ? '' : 's'}, {copies} {copies === '1' ? 'copy' : 'copies'} each, with crop marks. A coach sheet with the same numbers and full diagrams prints after the cards.</p>
        </div>
      ) : (
        <div className="mt-5">
          <Group label="Diagrams per landscape page">
            <Segmented label="Diagrams per page" value={layout} options={[{ id: '6', label: '6, large' }, { id: '12', label: '12, compact' }]} onChange={setLayout} />
          </Group>
        </div>
      )}
      {err && <p className="mt-3 font-semibold text-secondary-text">{err}</p>}
    </Sheet>
  )
}

function WristbandPreview({ cards, cols, rows, aspect }: { cards: { play: Play; n: number }[][]; cols: number; rows: number; aspect: number }) {
  const first = cards[0] ?? []
  return (
    <div className="bg-surface-2 p-4">
      <div className="mx-auto grid max-w-md overflow-hidden border-2 border-ink bg-surface" style={{ aspectRatio: aspect, gridTemplateColumns: `repeat(${cols}, 1fr)`, gridTemplateRows: `repeat(${rows}, 1fr)` }}>
        {Array.from({ length: cols * rows }, (_, i) => {
          const it = first[i]
          const row = Math.floor(i / cols)
          return (
            <div key={i} className={`flex min-w-0 items-center gap-1.5 px-1.5 ${i % cols ? 'border-l-2 border-l-ink' : ''} ${row ? 'border-t border-line' : ''} ${row % 2 ? 'bg-surface-2' : ''}`}>
              {it && <><span className="font-jersey text-lg leading-none">{it.n}</span><span className="truncate text-[10px] font-bold leading-tight">{it.play.name}</span></>}
            </div>
          )
        })}
      </div>
    </div>
  )
}
