import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import { BookOpen, Copy, Download, Ellipsis, FlipHorizontal2, GitBranchPlus, Import, ListChecks, Plus, Printer, Search, Trash2, X } from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import { db } from '../data/db'
import { useApp } from '../app/store'
import { LEVELS } from '../data/labels'
import { LEVEL_ORDER, type Level } from '../data/types'
import { Button, Chip, Group, HashRule, Jersey, Segmented, Slab, Toast, Wipe, inputCls, spring, titleCls, type ToastMsg } from '../ui/kit'
import { buildRecommended, missingRecommended, type Recommended } from './starter'
import { RecommendedSheet } from './RecommendedSheet'
import { mirrorPlay } from './geometry'
import { WRISTBAND_PRESETS, assignCallNumbers, paginate } from './layout'
import type { Play, Side } from './model'
import { PlayDiagram } from './PlayDiagram'
import { PlayEditor } from './PlayEditor'
import { LibraryBrowser } from './LibraryBrowser'
import { Sheet } from './Sheet'
import { ImportSheet } from './ImportSheet'
import { reformPlay } from './reform'
import { useRole } from '../sync/useRole'
import { SIDE_LABEL, writableSides } from '../sync/roles'
import {
  BLANK, EMPTY_FILTER, allFormations, allTags, shownTags, deletePlay, duplicatePlay, filterPlays, formationPlayers, formationsFor, newPlay, savePlay, usePlays,
  familyOf, groupFamilies, makeVariation, reparentAfterDelete,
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
  // ?library=O|D shows the built-in library in place of the list (Back returns to the list).
  const libParam = params.get('library')
  const library = libParam === 'O' || libParam === 'D' ? libParam : null
  // The editor owns its copy while open, so it gets one snapshot per id (later Dexie echoes are ignored).
  // `fresh` covers a just-created play that the live query hasn't returned yet.
  const [fresh, setFresh] = useState<Play | null>(null)
  const [snap, setSnap] = useState<Play | null>(null)
  const editing = !openId ? null
    : snap?.id === openId ? snap
    : plays?.find((p) => p.id === openId) ?? (fresh?.id === openId ? fresh : null)
  if (editing && editing !== snap) setSnap(editing) // pin it (render-time state update, React's derived-state pattern)
  const setEditing = (p: Play | null, swap = false) => {
    if (p && swap) {
      // moving between plays inside the editor (spin-offs): replace, so Back still goes to the playbook
      setFresh(p)
      setParams((q) => { const n = new URLSearchParams(q); n.set('play', p.id); return n }, { replace: true, state: loc.state })
    } else if (p) {
      setFresh(p)
      setParams((q) => { const n = new URLSearchParams(q); n.set('play', p.id); return n }, { state: { openedFromList: true } })
    } else if ((loc.state as { openedFromList?: boolean } | null)?.openedFromList) {
      nav(-1) // back to the list entry we came from, so Back after Close doesn't reopen the play
    } else {
      setParams((q) => { const n = new URLSearchParams(q); n.delete('play'); return n }, { replace: true })
    }
  }
  const openLibrary = (s: 'O' | 'D') => setParams((q) => { const n = new URLSearchParams(q); n.set('library', s); return n }, { state: { libraryFromList: true } })
  const setLibrarySide = (s: 'O' | 'D') => setParams((q) => { const n = new URLSearchParams(q); n.set('library', s); return n }, { replace: true, state: loc.state })
  const closeLibrary = () => {
    if ((loc.state as { libraryFromList?: boolean } | null)?.libraryFromList) nav(-1)
    else setParams((q) => { const n = new URLSearchParams(q); n.delete('library'); return n }, { replace: true })
  }
  // A ?play= that doesn't exist (deleted elsewhere, stale link) falls back to the list.
  const missing = !!openId && !!plays && !editing
  useEffect(() => {
    if (missing) setParams((q) => { const n = new URLSearchParams(q); n.delete('play'); return n }, { replace: true })
  }, [missing, setParams])
  const [sheet, setSheet] = useState<'new' | 'export' | 'recommended' | 'import' | null>(null)
  const [toast, setToast] = useState<ToastMsg | null>(null)
  const clearToast = useCallback(() => setToast(null), [])
  // A sheet or the editor opening retires the list's toast, so it never sits on top of either.
  useEffect(() => { if (sheet || openId) setToast(null) }, [sheet, openId])
  // Coordinators edit their own side; players and support staff view only.
  const { role, can } = useRole()
  const sides = writableSides(role, 'play')
  const readOnlyReason = (side: Side) => role === 'player'
    ? 'Your coaches draw the plays.'
    : `Only the ${SIDE_LABEL[side].toLowerCase()} staff can change this play.`

  const list = useMemo(() => groupFamilies(filterPlays(plays ?? [], filter)), [plays, filter])
  const byId = useMemo(() => new Map((plays ?? []).map((p) => [p.id, p])), [plays])
  const kids = useMemo(() => { const m = new Map<string, number>(); for (const p of plays ?? []) if (p.parentId) m.set(p.parentId, (m.get(p.parentId) ?? 0) + 1); return m }, [plays])
  const tags = useMemo(() => allTags(plays ?? []), [plays])
  const formations = useMemo(() => allFormations((plays ?? []).filter((p) => filter.side === 'all' || p.side === filter.side)), [plays, filter.side])

  const remove = async (p: Play) => {
    // a base play's variations stay a family: the oldest one becomes the new base
    const all = plays ?? []
    const before = all.filter((x) => x.parentId === p.id)
    const after = reparentAfterDelete(all, p.id)
    await db.transaction('rw', db.plays, async () => { await deletePlay(p.id); if (after.length) await db.plays.bulkPut(after) })
    if (editing?.id === p.id) setEditing(null)
    setToast({ text: `Deleted ${p.name}`, action: { label: 'Undo', run: () => void db.plays.bulkPut([p, ...before]) } })
  }
  /** A spin-off of `p` (optionally run from another formation); opens it in the editor. */
  const vary = async (p: Play, formation?: string, open = false) => {
    let v = makeVariation(p, plays ?? [], Date.now())
    if (formation) {
      const r = reformPlay(v, formation)
      if (!r) { setToast({ text: `Can't move this play to ${formation}` }); return null }
      v = { ...r.play, name: `${r.play.name}` === v.name ? `${v.name} (${formation})` : r.play.name, id: v.id, parentId: v.parentId, callNumber: v.callNumber }
    }
    await savePlay(v)
    if (open) setEditing(v, true)
    else setToast({ text: `Variation saved as ${v.name}`, action: { label: 'Open', run: () => setEditing(v) } })
    return v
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
  // Recommended starter plays for this program (scheme + levels) that aren't in the book yet.
  const team = useApp((s) => s.team)
  const program = team ?? { levels: ['varsity'] as Level[], offense: 'spread', defense: '43' }
  const toAdd = useMemo(() => (plays ? missingRecommended(program, plays, sides) : []), [plays, program, sides]) // eslint-disable-line react-hooks/exhaustive-deps
  const addRecommended = async (picks: Recommended[]) => {
    if (!picks.length) return
    const added = buildRecommended(picks, plays ?? [], program.levels)
    await db.plays.bulkPut(added)
    setSheet(null)
    setToast({ text: `Added ${added.length} play${added.length === 1 ? '' : 's'} to your playbook`, action: { label: 'Undo', run: () => void db.plays.bulkDelete(added.map((p) => p.id)) } })
  }
  const seed = () => addRecommended(toAdd)
  const [hideHint, setHideHint] = useState(() => readDismissed())
  const hintKey = toAdd.map((r) => r.libraryId).sort().join('|')
  const showHint = !!plays?.length && toAdd.length > 0 && hideHint !== hintKey
  const topLevel = LEVEL_ORDER.filter((l) => program.levels.includes(l)).at(-1) ?? 'varsity'
  const levelName = LEVELS.find((l) => l.id === topLevel)!.label

  return (
    <>
      <Wipe k={editing?.id ?? (library ? 'library' : 'book')} skipFirst />
      {editing ? (
        <PlayEditor key={editing.id} play={editing} onClose={() => setEditing(null)}
          family={familyOf(plays ?? [], editing)} onOpenPlay={(id) => { const p = byId.get(id); if (p) setEditing(p, true) }}
          onVariation={can('play', editing.side) ? async (cur, formation) => { await savePlay(cur); return vary(cur, formation, true) } : undefined}
          readOnly={!can('play', editing.side)} readOnlyReason={readOnlyReason(editing.side)}
          onDelete={can('play', editing.side) ? () => { const p = plays?.find((x) => x.id === editing.id) ?? editing; void remove(p) } : undefined} />
      ) : library ? (
        <LibraryBrowser side={library} onSide={setLibrarySide} plays={plays ?? []} onClose={closeLibrary} onOpen={setEditing} />
      ) : (
        <div className="min-h-full bg-bg text-ink" data-testid="playbook">
          <div className="mx-auto max-w-6xl px-5 pb-24 pt-6 md:px-10 md:pt-10">
            {/* header */}
            <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
              <div className="mr-auto">
                <h1 className={titleCls}>Playbook</h1>
                <p className="mt-2 flex items-baseline gap-2 text-muted">
                  <span className="font-jersey text-2xl text-ink">{plays?.length ?? 0}</span>
                  <span className="font-semibold">{plays?.length === 1 ? 'play' : 'plays'}</span>
                  {plays && list.length !== plays.length && <span>({list.length} shown)</span>}
                </p>
              </div>
              <Button variant="line" onClick={() => openLibrary(filter.side === 'D' ? 'D' : sides.length === 1 && sides[0] === 'D' ? 'D' : 'O')} data-testid="open-library"><BookOpen className="size-5" />Library</Button>
              {sides.length > 0 && <Button variant="line" onClick={() => setSheet('import')} data-testid="open-import"><Import className="size-5" />Import</Button>}
              <Button variant="line" onClick={() => setSheet('export')} disabled={!list.length}><Printer className="size-5" />Print</Button>
              {sides.length > 0 && <Slab onClick={() => setSheet('new')} data-testid="new-play"><Plus className="size-5" />New play</Slab>}
            </div>

            {showHint && (
              <motion.div layout initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} transition={spring} data-testid="recommended-hint"
                className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-1 border-l-4 border-primary bg-surface py-2 pl-4 pr-1">
                <ListChecks className="size-5 shrink-0 text-primary-text" aria-hidden />
                <p className="min-w-0 flex-1 font-semibold">{toAdd.length} play{toAdd.length === 1 ? '' : 's'} recommended for {levelName === 'JV' ? 'JV' : levelName.toLowerCase()} {toAdd.length === 1 ? "isn't" : "aren't"} in your playbook yet.</p>
                <Button variant="soft" onClick={() => setSheet('recommended')}>Review</Button>
                <button type="button" aria-label="Hide this suggestion" className="grid size-11 place-items-center text-muted hover:bg-surface-2 hover:text-ink"
                  onClick={() => { writeDismissed(hintKey); setHideHint(hintKey) }}><X className="size-5" /></button>
              </motion.div>
            )}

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
              <Empty onNew={sides.length ? () => setSheet('new') : undefined} onSeed={toAdd.length ? seed : undefined} onReview={toAdd.length ? () => setSheet('recommended') : undefined} onLibrary={() => openLibrary(sides[0] === 'D' ? 'D' : 'O')} />
            ) : (
              <LayoutGroup>
                <HashRule className="mt-6" />
                <motion.ul layout className={layout === 'wall' ? 'mt-4 grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-px bg-line' : ''} data-testid="play-grid">
                  <AnimatePresence mode="popLayout" initial={false}>
                    {list.map((p) => (
                      <motion.li key={p.id} layout transition={spring} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, x: -24 }}
                        className={layout === 'wall' ? 'bg-surface' : 'border-b border-line'}>
                        <PlayRow play={p} wall={layout === 'wall'} onOpen={() => setEditing(p)} editable={can('play', p.side)}
                          base={p.parentId ? byId.get(p.parentId)?.name : undefined} variations={kids.get(p.id) ?? 0}
                          onVary={() => void vary(p)} onDuplicate={() => duplicate(p)} onFlip={() => duplicate(p, true)} onDelete={() => remove(p)} />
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
            {sheet === 'export' && <ExportSheet plays={list} total={plays?.length ?? 0} onClose={() => setSheet(null)} onCallList={() => nav(`/print/calls${filter.tag !== 'all' ? `?tag=${encodeURIComponent(filter.tag)}` : ''}`)} />}
            {sheet === 'import' && <ImportSheet plays={plays ?? []} sides={sides} team={program} onClose={() => setSheet(null)}
              onDone={(added, open) => { setSheet(null); if (open) setEditing(open); else if (added.length) setToast({ text: `Imported ${added.length} play${added.length === 1 ? '' : 's'}`, action: { label: 'Undo', run: () => void db.plays.bulkDelete(added.map((p) => p.id)) } }) }} />}
            {sheet === 'recommended' && <RecommendedSheet team={program} plays={plays ?? []} sides={sides} onClose={() => setSheet(null)} onAdd={addRecommended} />}
          </AnimatePresence>
        </div>
      )}

      <Toast msg={toast} onDone={clearToast} testId="playbook-toast" />
    </>
  )
}

export { PlayEditor }

// ---------------------------------------------------------------- pieces

const PlayRow = memo(function PlayRow({ play, wall, editable, base, variations, onOpen, onVary, onDuplicate, onFlip, onDelete }: {
  play: Play; wall: boolean; editable: boolean; base?: string; variations: number
  onOpen: () => void; onVary: () => void; onDuplicate: () => void; onFlip: () => void; onDelete: () => void
}) {
  const [menu, setMenu] = useState(false)
  const meta = (
    <span className="flex flex-wrap gap-x-3 text-muted">
      <span className="font-semibold text-ink">{SIDE_NAME[play.side]}</span>
      {play.formation && <span>{play.formation}</span>}
      {play.concept && <span>{play.concept}</span>}
      {base && <span className="font-semibold text-primary-text" data-testid="variation-of">Spin-off of {base}</span>}
      {variations > 0 && <span className="font-semibold text-primary-text" data-testid="variation-count">+{variations} spin-off{variations === 1 ? '' : 's'}</span>}
    </span>
  )
  return (
    <div className={`group relative ${base && !wall ? 'ml-6 border-l-4 border-primary-soft pl-3 md:ml-10' : ''}`} data-variation={base ? 'true' : undefined}>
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
              {shownTags(play.tags).length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {shownTags(play.tags).slice(0, 5).map((t) => <span key={t} className="bg-primary-soft px-2 py-0.5 text-sm font-semibold text-on-primary-soft">{t}</span>)}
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
              className={`absolute right-1 z-20 w-52 slab-shadow border border-line border-t-4 border-t-primary bg-surface py-1 ${wall ? 'bottom-14' : 'top-[calc(50%+26px)]'}`} role="menu">
              <MenuItem onClick={() => { setMenu(false); onVary() }} icon={<GitBranchPlus className="size-4" />}>Make a spin-off</MenuItem>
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

const HINT_KEY = 'gc.recommendedHidden'
function readDismissed() { try { return localStorage.getItem(HINT_KEY) ?? '' } catch { return '' } }
function writeDismissed(v: string) { try { localStorage.setItem(HINT_KEY, v) } catch { /* storage blocked */ } }

function Empty({ onNew, onSeed, onReview, onLibrary }: { onNew?: () => void; onSeed?: () => void; onReview?: () => void; onLibrary: () => void }) {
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
          <Button variant="line" onClick={onLibrary}><BookOpen className="size-5" />Browse the library</Button>
          {onSeed && <Button variant="ghost" onClick={onSeed}>Add starter plays</Button>}
          {onReview && <Button variant="ghost" onClick={onReview}>Choose which</Button>}
        </div>
      </> : <>
        <h2 className="font-display mt-4 text-5xl">No plays yet</h2>
        <p className="mt-2 max-w-md text-muted">Plays your coaches draw show up here.</p>
      </>}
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

function ExportSheet({ plays, total, onClose, onCallList }: { plays: Play[]; total: number; onClose: () => void; onCallList: () => void }) {
  const [kind, setKind] = useState<'wristband' | 'calllist' | 'diagrams'>('wristband')
  const [layout, setLayout] = useState<'6' | '12'>('6')
  const [sizeId, setSizeId] = useState(WRISTBAND_PRESETS[0].id)
  const [copies, setCopies] = useState('3')
  const [cells, setCells] = useState<'calls' | 'diagrams'>('calls')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const size = WRISTBAND_PRESETS.find((s) => s.id === sizeId)!
  const cards = paginate(assignCallNumbers(plays), size.cols * size.rows)

  const go = async () => {
    if (kind === 'calllist') { onCallList(); return }
    setBusy(true)
    setErr(null)
    try {
      const ex = await import('./export')
      if (kind === 'diagrams') {
        const [cols, rows] = layout === '6' ? [3, 2] : [4, 3]
        ex.downloadBlob(await ex.callSheetPdf(plays, { cols, rows, title: 'Play diagrams' }), 'play-diagrams.pdf')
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
    <Sheet title="Print" onClose={onClose} footer={
      <Slab onClick={go} disabled={busy || !plays.length} data-testid="download-pdf">
        {kind === 'calllist' ? <><Printer className="size-5" />Open call sheet</> : <><Download className="size-5" />{busy ? 'Building PDF' : 'Download PDF'}</>}
      </Slab>
    }>
      <Segmented label="What to print" value={kind} options={[{ id: 'wristband', label: 'QB wristband' }, { id: 'calllist', label: 'Call sheet' }, { id: 'diagrams', label: 'Play diagrams' }]} onChange={setKind} />
      <p className="mt-3 text-muted">
        {plays.length} play{plays.length === 1 ? '' : 's'}{plays.length !== total ? ' from the current filter' : ''}, in call-number order. Every sheet uses the same numbers.
      </p>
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
      ) : kind === 'calllist' ? (
        <p className="mt-5 max-w-prose">One page for the play-caller: runs, passes, screens and defense, each call with its wristband number and a blank to tally how often you called it. It opens as a page you print or save as a PDF.</p>
      ) : (
        <div className="mt-5">
          <Group label="Diagrams per landscape page">
            <Segmented label="Diagrams per page" value={layout} options={[{ id: '6', label: '6, large' }, { id: '12', label: '12, compact' }]} onChange={setLayout} />
          </Group>
          <p className="mt-3 text-sm text-muted">Full diagrams with the play name and number, for the press box or a practice board.</p>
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
