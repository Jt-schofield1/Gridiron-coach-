import { useLiveQuery } from 'dexie-react-hooks'
import { AnimatePresence, Reorder, motion, useDragControls } from 'motion/react'
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { defaultLevel, rememberLevel } from '../data/level'
import { LEVELS } from '../data/labels'
import { useNavigate } from 'react-router'
import { AlertTriangle, GripVertical, Plus, Printer, RefreshCw, Users, X } from 'lucide-react'
import { db } from '../data/db'
import { type DepthChart, type Player, type Side } from '../data/types'
import { useApp } from '../app/store'
import { Button, Jersey, pageCls, Segmented, Slab, spring, titleCls, Toast, type ToastMsg } from '../ui/kit'
import { autoDepth } from './autoDepth'
import { useRole } from '../sync/useRole'
import { SIDE_LABEL, writableSides } from '../sync/roles'
import { moveId, ordinal } from './order'
import { AddToSlot } from './AddToSlot'
import { addToSlot, removeFromSlot } from './pick'

const SIDES: { id: Side; label: string }[] = [{ id: 'O', label: 'Offense' }, { id: 'D', label: 'Defense' }, { id: 'ST', label: 'Special teams' }]

export function conflicts(charts: DepthChart[], players: Map<string, Player>) {
  const starts = new Map<string, string[]>()
  for (const c of charts) for (const s of c.slots) if (s.playerIds[0]) starts.set(s.playerIds[0], [...(starts.get(s.playerIds[0]) ?? []), `${c.side}:${s.slot}`])
  const out: { id: string; msg: string; kind: 'twoway' | 'hurt' }[] = []
  for (const [id, slots] of starts) {
    const p = players.get(id); if (!p) continue
    const sides = new Set(slots.map((s) => s.split(':')[0]).filter((s) => s !== 'ST'))
    if (sides.size > 1) out.push({ id, msg: `${p.first} ${p.last} starts both ways (${slots.map((s) => s.split(':')[1]).join(', ')})`, kind: 'twoway' })
    if (p.status === 'injured' || p.status === 'out') out.push({ id, msg: `${p.first} ${p.last} is ${p.status} but listed as a starter`, kind: 'hurt' })
  }
  return out
}

export default function DepthPage() {
  const team = useApp((s) => s.team)!
  const nav = useNavigate()
  const [level, setLevelState] = useState(() => defaultLevel(team.levels))
  const setLevel = (l: typeof level) => { setLevelState(l); rememberLevel(l) }
  const [side, setSide] = useState<Side>('O')
  const charts = useLiveQuery(() => db.depth.toArray(), [])
  const players = useLiveQuery(() => db.players.toArray(), [])
  const byId = useMemo(() => new Map((players ?? []).map((p) => [p.id, p])), [players])
  const levelCharts = (charts ?? []).filter((c) => c.id.endsWith(`-${level}`))
  const chart = levelCharts.find((c) => c.side === side)
  const warn = conflicts(levelCharts, new Map([...byId].filter(([, p]) => p.level === level)))
  const { role, can } = useRole()
  const editable = can('depth', side)
  const rebuildable = writableSides(role, 'depth')
  // Devices that can't read the roster (players) get names from the synced chart itself.
  // A player moved to another level (or removed) drops off this level's chart; the id stays so moving back restores the spot.
  const who = (id: string): Pick<Player, 'first' | 'last' | 'number' | 'status'> | undefined => {
    const p = byId.get(id)
    if (p) return p.level === level ? p : undefined
    return chart?.names?.[id] ? { ...chart.names[id], status: 'active' } : undefined
  }
  const [toast, setToast] = useState<ToastMsg | null>(null)
  const clearToast = useCallback(() => setToast(null), [])
  // Middle school and freshman teams play kids both ways as a matter of course: say so without the alarm.
  const youth = level === 'middle' || level === 'freshman'
  const twoWay = warn.filter((w) => w.kind === 'twoway')
  const [said, setSaid] = useState('')
  // Keyboard reorder: keep focus on the grip of the player that moved once the list re-renders.
  const grips = useRef(new Map<string, HTMLButtonElement>())
  const refocus = useRef<string | null>(null)
  useEffect(() => {
    const id = refocus.current
    if (!id) return
    refocus.current = null
    grips.current.get(id)?.focus()
  })

  const reorder = async (slot: string, ids: string[]) => {
    if (!chart || !editable) return
    await db.depth.put({ ...chart, slots: chart.slots.map((s) => (s.slot === slot ? { ...s, playerIds: ids } : s)) })
  }
  const step = async (slot: string, ids: string[], i: number, dir: -1 | 1) => {
    const next = moveId(ids, i, dir)
    const p = who(ids[i])
    if (!next || !p) return
    refocus.current = `${slot}:${ids[i]}` // a player can be listed in several slots
    await reorder(slot, next)
    setSaid(`${p.first} ${p.last} is now ${ordinal(i + dir + 1)} at ${slot}`)
  }
  /** One tap for the usual fix: move the hurt starter behind the first healthy backup in each slot they start. */
  const benchFix = (id: string) => {
    const p = byId.get(id)
    const targets = levelCharts.filter((c) => can('depth', c.side)).flatMap((c) => c.slots.filter((s) => s.playerIds[0] === id).map((s) => {
      const next = s.playerIds.find((x) => { const q = byId.get(x); return q && q.level === level && q.status !== 'injured' && q.status !== 'out' })
      return next ? { c, s, next } : null
    })).filter((x) => !!x)
    if (!p || !targets.length) return null
    const first = byId.get(targets[0].next)!
    return {
      label: targets.length === 1 ? `Start ${first.first} ${first.last}` : 'Start the backups',
      run: async () => {
        const before = levelCharts.filter((c) => targets.some((t) => t.c.id === c.id))
        await db.depth.bulkPut(before.map((c) => ({ ...c, slots: c.slots.map((s) => {
          const t = targets.find((x) => x.c.id === c.id && x.s.slot === s.slot)
          if (!t) return s
          const rest = s.playerIds.filter((x) => x !== id)
          const at = rest.indexOf(t.next) + 1
          return { ...s, playerIds: [...rest.slice(0, at), id, ...rest.slice(at)] }
        }) })))
        setToast({ text: `${p.first} ${p.last} moved behind ${targets.length === 1 ? `${first.first} ${first.last}` : 'the backups'}`, action: { label: 'Undo', run: () => void db.depth.bulkPut(before) } })
      },
    }
  }
  // The slot being filled by hand. A level with no chart yet (added later in Settings) starts from the empty slots.
  const [adding, setAdding] = useState<string | null>(null)
  const baseChart = chart ?? autoDepth([], level).find((c) => c.side === side)!
  const addPlayer = async (slot: string, p: Player) => {
    setAdding(null)
    const next = addToSlot(baseChart, slot, p.id)
    if (!next || !editable) return
    await db.depth.put(next)
    const rank = next.slots.find((s) => s.slot === slot)!.playerIds.filter((id) => !!who(id) || id === p.id).length
    setToast({ text: `${p.first} ${p.last} added at ${slot}, ${ordinal(rank)}`, action: { label: 'Undo', run: () => void (chart ? db.depth.put(chart) : db.depth.delete(next.id)) } })
  }
  const takeOff = async (slot: string, id: string) => {
    const p = who(id)
    const next = chart && removeFromSlot(chart, slot, id)
    if (!next || !editable || !p) return
    await db.depth.put(next)
    setToast({ text: `${p.first} ${p.last} taken off ${slot}`, action: { label: 'Undo', run: () => void db.depth.put(chart) } })
  }

  const rebuild = async () => {
    const before = (charts ?? []).filter((c) => c.id.endsWith(`-${level}`) && rebuildable.includes(c.side))
    await db.depth.bulkPut(autoDepth(players ?? [], level).filter((c) => rebuildable.includes(c.side)))
    // Rebuilding throws away hand-made order, so it can always be taken back.
    if (before.length) setToast({ text: 'Rebuilt from the roster', action: { label: 'Undo', run: () => void db.depth.bulkPut(before) } })
  }

  if (!charts || !players) return null
  const levelPlayers = players.filter((p) => p.level === level)
  const listed = chart?.slots.some((s) => s.playerIds.some((id) => !!who(id))) ?? false

  return (
    <div className={pageCls}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className={titleCls}>Depth chart</h1>
          <p className="mt-2 text-muted">{editable ? 'Starters are first. Drag a player by the grip (or focus it and use the arrow keys); Add player puts anyone in a spot.' : role === 'player' ? 'Starters are first.' : `Starters are first. Only the ${SIDE_LABEL[side].toLowerCase()} staff can reorder this side.`}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {listed && rebuildable.length > 0 && <Button variant="line" onClick={rebuild}><RefreshCw size={18} />Rebuild from roster</Button>}
          {listed && <Button variant="line" onClick={() => nav(`/print/depth?level=${level}`)} data-testid="print-depth"><Printer size={18} />Print</Button>}
        </div>
      </div>
      <div className="mt-6 flex flex-wrap items-center gap-6">
        <Segmented label="Side of the ball" value={side} onChange={setSide} options={SIDES} />
        {team.levels.length > 1 && <Segmented label="Level" value={level} onChange={setLevel} options={LEVELS.filter((l) => team.levels.includes(l.id)).map((l) => ({ id: l.id, label: l.label }))} />}
      </div>
      {warn.some((w) => w.kind === 'hurt') && (
        <motion.ul initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="mt-5 grid gap-1 border-l-8 border-primary bg-ink p-4 text-bg" data-testid="depth-hurt">
          {warn.filter((w) => w.kind === 'hurt').map((w, i) => {
            const fix = benchFix(w.id)
            return (
              <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 font-semibold">
                <AlertTriangle size={18} className="shrink-0" /><span className="min-w-0 flex-1">{w.msg}</span>
                {fix && <button type="button" onClick={fix.run} className="min-h-11 px-2 font-bold underline underline-offset-4">{fix.label}</button>}
              </li>
            )
          })}
        </motion.ul>
      )}
      {twoWay.length > 0 && (
        <details className="mt-3 border-b border-dashed border-line pb-2">
          <summary className="min-h-11 cursor-pointer py-3 leading-5 font-semibold">
            {twoWay.length} player{twoWay.length === 1 ? ' starts' : 's start'} both ways <span className="font-normal text-muted">{youth ? '(normal at this level; make sure each has a backup)' : '(worth checking conditioning and backups)'}</span>
          </summary>
          <ul className="mt-1 grid gap-1">{twoWay.map((w, i) => <li key={i} className="text-sm">{w.msg}</li>)}</ul>
        </details>
      )}
      <p className="sr-only" aria-live="polite" role="status">{said}</p>

      {!listed && (
        <div className="cut mt-8 border-t-4 border-primary bg-surface px-8 py-10" data-testid="depth-empty">
          <Users className="size-14 text-muted" strokeWidth={1.6} aria-hidden />
          {levelPlayers.length === 0 ? (
            <>
              <h2 className="mt-4 font-display text-5xl">Nobody on the roster yet</h2>
              <p className="mt-2 max-w-md text-muted">Add players with their positions on the Roster and the depth chart fills itself in.</p>
              <Slab className="mt-6" onClick={() => nav('/roster')}>Go to the Roster</Slab>
            </>
          ) : (
            <>
              <h2 className="mt-4 font-display text-5xl">Nobody listed here yet</h2>
              <p className="mt-2 max-w-md text-muted">{levelPlayers.length} player{levelPlayers.length === 1 ? '' : 's'} on the roster at this level. Build the chart from their positions, then drag to adjust{editable ? ', or add players spot by spot below' : ''}.</p>
              {rebuildable.length > 0 && <div className="mt-6 flex flex-wrap items-center gap-4">
                <Slab onClick={rebuild}><RefreshCw size={18} />Build from roster</Slab>
                <Button variant="line" onClick={() => nav('/roster')}>Open the Roster</Button>
              </div>}
            </>
          )}
        </div>
      )}
      {/* a chart that exists but lists nobody (no positions matched) still offers Add player in every spot */}
      {(listed || (editable && !!chart && levelPlayers.length > 0)) && (
        <div className="mt-6 grid gap-x-6 gap-y-7 sm:grid-cols-2 lg:grid-cols-3">
          {baseChart.slots.map((s) => {
            const ids = s.playerIds.filter((id) => !!who(id))
            return (
              <motion.section key={`${baseChart.id}-${s.slot}`} layout transition={spring} className="min-w-0" aria-labelledby={`slot-${s.slot}`}>
                <h2 id={`slot-${s.slot}`} className="mb-1 border-b-2 border-ink pb-1 font-display text-3xl">{s.slot}</h2>
                {ids.length === 0 && <p className="py-3 text-sm text-muted">Nobody listed yet.</p>}
                <Reorder.Group axis="y" values={ids} onReorder={(next) => { if (editable) void reorder(s.slot, next) }} className="grid">
                  {ids.map((id, i) => (
                    <DepthRow key={id} id={id} p={who(id)!} i={i} slot={s.slot} editable={editable} onRemove={() => void takeOff(s.slot, id)}
                      gripRef={(el) => { if (el) grips.current.set(`${s.slot}:${id}`, el); else grips.current.delete(`${s.slot}:${id}`) }}
                      onKey={(e) => {
                        const dir = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0
                        if (!dir) return
                        e.preventDefault()
                        void step(s.slot, ids, i, dir)
                      }} />
                  ))}
                </Reorder.Group>
                {editable && (
                  <button type="button" onClick={() => setAdding(s.slot)} data-testid="depth-add" aria-label={`Add a player at ${s.slot}`}
                    className="mt-1 inline-flex min-h-11 items-center gap-2 pr-3 text-sm font-semibold text-primary-text hover:underline">
                    <Plus size={18} aria-hidden />Add player
                  </button>
                )}
              </motion.section>
            )
          })}
        </div>
      )}
      <AnimatePresence>
        {adding && <AddToSlot key={adding} slot={adding} side={side} level={level} players={players} charts={levelCharts} onPick={(p) => void addPlayer(adding, p)} onClose={() => setAdding(null)} />}
      </AnimatePresence>
      <Toast msg={toast} onDone={clearToast} testId="depth-toast" />
    </div>
  )
}

/** One depth row. Only the grip starts a drag, so swiping anywhere else on the row scrolls the page on iPad. */
function DepthRow({ id, p, i, slot, editable, gripRef, onKey, onRemove }: {
  id: string; p: Pick<Player, 'first' | 'last' | 'number' | 'status'>; i: number; slot: string; editable: boolean; onRemove: () => void
  gripRef: (el: HTMLButtonElement | null) => void; onKey: (e: KeyboardEvent<HTMLButtonElement>) => void
}) {
  const controls = useDragControls()
  const name = `${p.first} ${p.last}`.trim()
  return (
    <Reorder.Item value={id} dragListener={false} dragControls={controls} data-testid="depth-row"
      className="flex min-h-13 min-w-0 items-center gap-2 border-b border-line bg-bg py-1"
      whileDrag={{ scale: 1.04, boxShadow: '8px 8px 0 var(--border)', zIndex: 5 }}>
      {editable && (
      <button type="button" ref={gripRef} onPointerDown={(e) => { e.preventDefault(); controls.start(e) }} onKeyDown={onKey}
          aria-label={`${name}, ${ordinal(i + 1)} at ${slot}. Reorder`} aria-keyshortcuts="ArrowUp ArrowDown" data-testid="depth-grip"
          className="grid size-11 shrink-0 cursor-grab touch-none place-items-center text-muted hover:bg-surface-2 hover:text-ink active:cursor-grabbing">
          <GripVertical size={18} aria-hidden />
        </button>
      )}
      <Jersey n={p.number} size="sm" tone={i === 0 ? 'primary' : 'quiet'} />
      <span className={`min-w-0 flex-1 truncate ${i === 0 ? 'font-bold' : 'font-medium'}`} title={name}>{name}</span>
      <span className="shrink-0 text-xs text-muted">{ordinal(i + 1)}</span>
      {p.status !== 'active' && <span className="status-tag">{p.status}</span>}
      {editable && (
        <button type="button" onClick={onRemove} aria-label={`Take ${name} off ${slot}`} data-testid="depth-remove"
          className="grid size-11 shrink-0 place-items-center text-muted hover:bg-surface-2 hover:text-ink">
          <X size={16} aria-hidden />
        </button>
      )}
    </Reorder.Item>
  )
}
