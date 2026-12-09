/**
 * Library: the built-in offense catalog and every defensive call (front x coverage x pressure),
 * browsable, searchable and copyable into the playbook. A copy is an ordinary play, so the
 * PlayEditor is where a coach makes it their own.
 */
import { AnimatePresence, motion } from 'motion/react'
import { ArrowLeft, Check, Plus, Search } from 'lucide-react'
import { memo, useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { useApp } from '../app/store'
import { uid } from '../data/db'
import { LEVELS } from '../data/labels'
import { LEVEL_ORDER, type Level } from '../data/types'
import { SIDE_LABEL } from '../sync/roles'
import { useRole } from '../sync/useRole'
import { Button, Chip, HashRule, Segmented, Slab, Toast, inputCls, spring, type ToastMsg } from '../ui/kit'
import { COVERAGES, FRONTS, OFFENSE_CATALOG, PRESSURES, formationById } from './library'
import {
  EMPTY_DEFENSE, EMPTY_OFFENSE, addFromLibrary, distinctCalls, filterCalls, filterOffense, groupCalls, groupOffense, libraryCopies, libraryPlay,
  offenseFormations, type DefenseFilter, type Group, type OffenseFilter,
} from './library/browse'
import type { Play, PlayPlayer } from './model'
import { PlayDiagram } from './PlayDiagram'
import { nextCallNumber, savePlay } from './plays'
import { Sheet } from './Sheet'
import { fitsProgram, libraryTier, programTier, type Tier } from './starter'

type LibSide = 'O' | 'D'
/** One tile: library id, display name and a short line under it. */
interface Item { id: string; name: string; meta: string }

const CALLS = distinctCalls()
/** Defensive calls are drawn against the same balanced pro look buildDefense aligns to. */
const GHOST: PlayPlayer[] = formationById('pistol-ace')!.players()
const QB = { under: 'under center', gun: 'shotgun', pistol: 'pistol' } as const
function offMeta(formation: string) {
  const f = formationById(formation)
  return f ? `${f.personnel} personnel, ${QB[f.qb]}` : ''
}
/** Tiles shown per group before "Show all". */
const PEEK = 8
/** Shown on a tile that asks more than the program installs, when the coach browses everything. */
const TIER_NOTE: Record<Tier, string> = { basic: '', jv: 'JV and up', varsity: 'Varsity level' }

export function LibraryBrowser({ side, onSide, plays, onClose, onOpen }: {
  side: LibSide
  onSide: (s: LibSide) => void
  plays: Play[]
  onClose: () => void
  /** open a playbook play in the editor */
  onOpen: (p: Play) => void
}) {
  const { role, can } = useRole()
  const canAdd = can('play', side)
  const [off, setOff] = useState<OffenseFilter>(EMPTY_OFFENSE)
  const [def, setDef] = useState<DefenseFilter>(EMPTY_DEFENSE)
  const [detail, setDetail] = useState<Item | null>(null)
  const [toast, setToast] = useState<ToastMsg | null>(null)
  const clearToast = useCallback(() => setToast(null), [])
  // Call numbers handed out before the live query catches up (two quick taps must not share one).
  const pending = useRef<Play[]>([])
  // The program's level carries into the library: a middle school staff sees what fits its kids first.
  const levels = useApp((s) => s.team?.levels) ?? (['varsity'] as Level[])
  const tier = programTier(levels)
  const levelName = LEVELS.find((l) => l.id === LEVEL_ORDER.filter((x) => levels.includes(x)).at(-1))?.label ?? 'Varsity'
  const [fitOnly, setFitOnly] = useState(tier !== 'varsity')
  const offense = useMemo(() => (fitOnly ? OFFENSE_CATALOG.filter((e) => fitsProgram(e.id, levels)) : OFFENSE_CATALOG), [fitOnly, levels])
  const calls = useMemo(() => (fitOnly ? CALLS.filter((e) => fitsProgram(e.id, levels)) : CALLS), [fitOnly, levels])
  const formations = useMemo(() => offenseFormations(offense), [offense])

  const copies = useMemo(() => libraryCopies([...plays, ...pending.current]), [plays])
  const groups: Group<Item>[] = useMemo(() => {
    if (side === 'O') {
      return groupOffense(filterOffense(offense, off), off.groupBy).map((g) => ({
        ...g, items: g.items.map((e) => ({ id: e.id, name: e.name, meta: off.groupBy === 'concept' ? offMeta(e.formation) : e.type === 'run' ? 'Run' : 'Pass' })),
      }))
    }
    return groupCalls(filterCalls(calls, def)).map((g) => ({
      ...g, items: g.items.map((e) => ({ id: e.id, name: e.name, meta: (e.call.pressure === 'none' ? COVERAGES.find((c) => c.id === e.call.coverage) : PRESSURES.find((p) => p.id === e.call.pressure))?.blurb ?? '' })),
    }))
  }, [side, off, def, offense, calls])
  const shown = groups.reduce((n, g) => n + g.items.length, 0)

  const add = async (item: Item) => {
    const all = [...plays, ...pending.current]
    const p = addFromLibrary(item.id, uid(), nextCallNumber(all))
    if (!p) return
    pending.current = [...pending.current, p]
    await savePlay(p)
    setToast({ text: `Added ${p.name} as call ${p.callNumber}`, action: { label: 'Open it', run: () => onOpen(p) } })
  }
  const openCopy = (libraryId: string) => {
    const id = copies.get(libraryId)
    const p = plays.find((x) => x.id === id) ?? pending.current.find((x) => x.id === id)
    if (p) onOpen(p)
  }
  const clear = () => (side === 'O' ? setOff((f) => ({ ...EMPTY_OFFENSE, groupBy: f.groupBy })) : setDef({ ...EMPTY_DEFENSE, pressure: 'all' }))

  return (
    <div className="min-h-full bg-bg text-ink" data-testid="library">
      <div className="mx-auto max-w-6xl px-5 pb-28 pt-4 md:px-10 md:pt-8">
        <button type="button" onClick={onClose} aria-label="Back to playbook" data-testid="library-close" className="-ml-2 inline-flex min-h-11 items-center gap-2 px-2 font-semibold text-muted hover:text-ink">
          <ArrowLeft className="size-5" />Playbook
        </button>

        {/* header: the title slab, with the side switch hanging off it like a score bug */}
        <header className="mt-2 flex flex-wrap items-end gap-x-8 gap-y-4">
          <div className="mr-auto">
            <h1 className="font-display text-6xl md:text-7xl">Library</h1>
            <p className="mt-2 max-w-xl text-muted">Built-in plays and defensive calls. Add one and it becomes your play: rename it, move players, redraw routes.</p>
          </div>
          <div role="tablist" aria-label="Side of the ball" className="flex">
            {(['O', 'D'] as const).map((s) => {
              const on = side === s
              const n = s === 'O' ? offense.length : calls.length
              return (
                <button key={s} type="button" role="tab" aria-selected={on} onClick={() => onSide(s)} data-testid={`library-${s}`}
                  className={`relative -ml-px flex min-h-14 items-baseline gap-2 px-6 ${on ? 'text-on-primary' : 'text-ink'}`}>
                  {on && <motion.span layoutId="lib-side" transition={spring} style={{ skewX: -12 }} aria-hidden className="absolute inset-0 bg-primary" />}
                  {!on && <span aria-hidden className="absolute inset-0 -skew-x-12 border-2 border-line bg-surface" />}
                  <span className="relative font-display text-3xl">{SIDE_LABEL[s]}</span>
                  <span className={`relative font-jersey text-lg ${on ? '' : 'text-muted'}`}>{n}</span>
                </button>
              )
            })}
          </div>
        </header>

        {!canAdd && (
          <p className="mt-5 border-l-4 border-primary bg-surface px-4 py-3" data-testid="library-readonly">
            {role === 'player' ? 'Browse all you like. Your coaches add plays to the playbook.' : `You can browse these. Only the ${SIDE_LABEL[side].toLowerCase()} staff can add them to the playbook.`}
          </p>
        )}

        {tier !== 'varsity' && (
          <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2" data-testid="library-level">
            <Segmented label="Which plays" value={fitOnly ? 'fit' : 'all'} onChange={(v) => setFitOnly(v === 'fit')}
              options={[{ id: 'fit', label: `Fits ${levelName === 'JV' ? 'JV' : levelName.toLowerCase()}` }, { id: 'all', label: 'Everything' }]} />
            <p className="min-w-0 flex-1 basis-64 text-sm text-muted">{fitOnly
              ? `Plays ${levelName === 'Middle school' ? 'middle schoolers' : 'your players'} can learn in a season: one blocking rule, quick throws, simple coverages.`
              : 'Plays above your level are marked, for when your players are ready.'}</p>
          </div>
        )}

        {/* filters */}
        <div className="mt-7 flex flex-wrap items-end gap-x-6 gap-y-3">
          <label className="relative min-w-60 flex-1">
            <Search className="pointer-events-none absolute left-0.5 top-1/2 size-5 -translate-y-1/2 text-muted" />
            <input type="search" value={side === 'O' ? off.q : def.q} aria-label="Search the library"
              onChange={(e) => (side === 'O' ? setOff((f) => ({ ...f, q: e.target.value })) : setDef((f) => ({ ...f, q: e.target.value })))}
              placeholder={side === 'O' ? 'Search concept, formation or personnel' : 'Search front, coverage or blitz'} className={`${inputCls} pl-8`} />
          </label>
          {side === 'O' && (
            <div className="w-full sm:w-60">
              <select value={off.formation} onChange={(e) => setOff((f) => ({ ...f, formation: e.target.value }))} aria-label="Formation filter"
                className={`${inputCls} cursor-pointer appearance-none`}>
                <option value="all">Every formation</option>
                {formations.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            </div>
          )}
        </div>
        {side === 'O' ? (
          <div className="mt-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
            <Segmented label="Run or pass" value={off.type} onChange={(type) => setOff((f) => ({ ...f, type }))}
              options={[{ id: 'all', label: 'All' }, { id: 'run', label: 'Runs' }, { id: 'pass', label: 'Passes' }]} />
            <Segmented label="Group by" value={off.groupBy} onChange={(groupBy) => setOff((f) => ({ ...f, groupBy }))}
              options={[{ id: 'concept', label: 'By concept' }, { id: 'formation', label: 'By formation' }]} />
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            <ChipRow label="Front">
              <Chip on={def.front === 'all'} onClick={() => setDef((f) => ({ ...f, front: 'all' }))}>Any front</Chip>
              {FRONTS.map((x) => <Chip key={x.id} on={def.front === x.id} onClick={() => setDef((f) => ({ ...f, front: f.front === x.id ? 'all' : x.id }))}>{x.name}</Chip>)}
            </ChipRow>
            <ChipRow label="Coverage">
              <Chip on={def.coverage === 'all'} onClick={() => setDef((f) => ({ ...f, coverage: 'all' }))}>Any coverage</Chip>
              {COVERAGES.map((x) => <Chip key={x.id} on={def.coverage === x.id} onClick={() => setDef((f) => ({ ...f, coverage: f.coverage === x.id ? 'all' : x.id }))}>{x.name}</Chip>)}
            </ChipRow>
            <ChipRow label="Pressure">
              <Chip on={def.pressure === 'all'} onClick={() => setDef((f) => ({ ...f, pressure: 'all' }))}>Any</Chip>
              {PRESSURES.map((x) => <Chip key={x.id} on={def.pressure === x.id} onClick={() => setDef((f) => ({ ...f, pressure: f.pressure === x.id ? 'all' : x.id }))}>{x.id === 'none' ? 'No blitz' : x.name}</Chip>)}
            </ChipRow>
          </div>
        )}

        <p className="mt-6 text-muted" aria-live="polite">
          <span className="font-jersey text-2xl text-ink">{shown}</span> <span className="font-semibold">{side === 'O' ? (shown === 1 ? 'play' : 'plays') : (shown === 1 ? 'call' : 'calls')}</span>
          {groups.length > 1 && <> in {groups.length} {side === 'O' ? (off.groupBy === 'concept' ? 'concepts' : 'formations') : 'fronts'}</>}
        </p>
        <HashRule className="mt-3" />

        {groups.length === 0 ? (
          <p className="mt-12 text-center text-muted">Nothing in the library matches. <button type="button" className="min-h-11 font-semibold text-primary-text underline" onClick={clear}>Clear filters</button></p>
        ) : (
          <div className="space-y-10 pt-6">
            {groups.map((g) => (
              <LibGroup key={`${side}-${g.key}`} group={g} side={side} canAdd={canAdd} copies={copies} tier={tier}
                onAdd={add} onOpen={openCopy} onDetail={setDetail} />
            ))}
          </div>
        )}
      </div>

      <AnimatePresence>
        {detail && (
          <Detail item={detail} side={side} canAdd={canAdd} inBook={copies.has(detail.id)} onClose={() => setDetail(null)}
            onAdd={() => { void add(detail); setDetail(null) }} onOpen={() => openCopy(detail.id)} />
        )}
      </AnimatePresence>
      <Toast msg={toast} onDone={clearToast} ms={4000} testId="library-toast" />
    </div>
  )
}

function ChipRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="-mx-5 flex items-center gap-3 overflow-x-auto whitespace-nowrap px-6 py-1 [&>*]:shrink-0 md:-mx-10 md:px-10 lg:mx-0 lg:flex-wrap lg:px-1">
      <span className="w-20 shrink-0 font-semibold text-muted">{label}</span>
      {children}
    </div>
  )
}

function LibGroup({ group, side, canAdd, copies, tier, onAdd, onOpen, onDetail }: {
  group: Group<Item>; side: LibSide; canAdd: boolean; copies: Map<string, string>; tier: Tier
  onAdd: (i: Item) => void; onOpen: (libraryId: string) => void; onDetail: (i: Item) => void
}) {
  const [all, setAll] = useState(false)
  const items = all ? group.items : group.items.slice(0, PEEK)
  return (
    <section aria-label={group.label} data-testid="library-group">
      {/* group banner: a slanted lower-third with the name, count and kind */}
      <div className="flex flex-wrap items-end gap-x-4 gap-y-1">
        <h2 className="relative -ml-1 py-1.5 pl-4 pr-9 font-display text-3xl text-on-primary md:text-4xl">
          <span aria-hidden className="absolute inset-0 bg-primary [clip-path:polygon(0_0,100%_0,calc(100%-20px)_100%,0_100%)]" />
          <span className="relative">{group.label}</span>
        </h2>
        <span className="pb-1.5 font-jersey text-2xl">{group.items.length}</span>
        {group.detail && <span className="pb-2 text-muted">{group.detail}</span>}
      </div>
      <ul className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] border-l border-t border-line">
        {items.map((it) => (
          <li key={it.id} className="border-b border-r border-line bg-surface">
            <Tile item={it} side={side} canAdd={canAdd} inBook={copies.has(it.id)} above={aboveNote(it.id, tier)} onAdd={() => onAdd(it)} onOpen={() => onOpen(it.id)} onDetail={() => onDetail(it)} />
          </li>
        ))}
      </ul>
      {group.items.length > PEEK && (
        <Button variant="ghost" className="mt-2" onClick={() => setAll((a) => !a)}>
          {all ? 'Show fewer' : `Show all ${group.items.length}`}
        </Button>
      )}
    </section>
  )
}

/** "JV and up" / "Varsity level" when a library play asks more than the program installs. */
function aboveNote(libraryId: string, tier: Tier): string {
  const t = libraryTier(libraryId)
  const order: Tier[] = ['basic', 'jv', 'varsity']
  return order.indexOf(t) > order.indexOf(tier) ? TIER_NOTE[t] : ''
}

const Tile = memo(function Tile({ item, side, canAdd, inBook, above, onAdd, onOpen, onDetail }: {
  item: Item; side: LibSide; canAdd: boolean; inBook: boolean; above: string; onAdd: () => void; onOpen: () => void; onDetail: () => void
}) {
  const play = useMemo(() => libraryPlay(item.id), [item.id])
  if (!play) return null
  return (
    <div className="flex h-full flex-col" data-testid="library-item" data-library-id={item.id}>
      <motion.button type="button" onClick={onDetail} whileTap={{ scale: 0.99 }} transition={spring} className="block w-full flex-1 text-left" aria-label={`Preview ${item.name}`}>
        <div className="aspect-[16/10] w-full border-b border-line bg-surface-2">
          <PlayDiagram play={play} view="fit" aspect={1.6} weight={1.45} labels={false} ghost={side === 'D' ? GHOST : undefined} className="size-full" aria-hidden="true" />
        </div>
        <div className="px-3 pb-1 pt-2.5">
          <h3 className="font-display line-clamp-2 text-2xl">{item.name}</h3>
          <p className="mt-0.5 line-clamp-1 text-sm text-muted">{item.meta}</p>
        </div>
      </motion.button>
      <div className="flex min-h-12 items-center justify-end gap-1 px-1.5 pb-1.5">
        {above && !inBook && <span className="mr-auto px-1.5 text-sm font-semibold text-muted" data-testid="library-above">{above}</span>}
        {inBook && (
          <button type="button" onClick={onOpen} className="mr-auto inline-flex min-h-11 items-center gap-1.5 px-2 text-sm font-semibold text-primary-text" aria-label={`Open ${item.name} from your playbook`}>
            <Check className="size-4" />In playbook
          </button>
        )}
        {canAdd && (
          <Button variant={inBook ? 'ghost' : 'soft'} onClick={onAdd} aria-label={`Add ${item.name} to my playbook`} data-testid="library-add">
            <Plus className="size-4" />{inBook ? 'Add again' : 'Add'}
          </Button>
        )}
      </div>
    </div>
  )
})

function Detail({ item, side, canAdd, inBook, onClose, onAdd, onOpen }: {
  item: Item; side: LibSide; canAdd: boolean; inBook: boolean; onClose: () => void; onAdd: () => void; onOpen: () => void
}) {
  const play = useMemo(() => libraryPlay(item.id), [item.id])
  if (!play) return null
  const call = play.call
  const parts = call ? ([
    FRONTS.find((f) => f.id === call.front), COVERAGES.find((c) => c.id === call.coverage), call.pressure !== 'none' ? PRESSURES.find((p) => p.id === call.pressure) : undefined,
  ] as ({ name: string; blurb: string } | undefined)[]).filter((x): x is { name: string; blurb: string } => !!x) : []
  return (
    <Sheet title={item.name} onClose={onClose} wide footer={
      <div className="flex flex-wrap items-center justify-end gap-3">
        {inBook && <Button variant="line" onClick={onOpen}>Open my copy</Button>}
        {canAdd
          ? <Slab onClick={onAdd} data-testid="library-detail-add"><Plus className="size-5" />Add to my playbook</Slab>
          : <span className="text-muted">Only the {SIDE_LABEL[side].toLowerCase()} staff can add this.</span>}
      </div>
    }>
      <div className="aspect-[16/9] border border-line bg-surface-2">
        <PlayDiagram play={play} view="fit" aspect={16 / 9} weight={1.2} ghost={side === 'D' ? GHOST : undefined} className="size-full" title={item.name} />
      </div>
      {parts.length > 0 && (
        <dl className="mt-4 grid gap-x-6 gap-y-3 sm:grid-cols-3">
          {parts.map((x) => <div key={x.name}><dt className="font-display text-2xl">{x.name}</dt><dd className="text-muted">{x.blurb}</dd></div>)}
        </dl>
      )}
      {play.notes && <p className="mt-4 max-w-prose">{play.notes}</p>}
      {side === 'D' && <p className="mt-3 text-sm text-muted">Shown against a balanced pro set. Every defender carries a rule, so the 3D sim re-aligns each one against whatever the offense lines up in.</p>}
    </Sheet>
  )
}
