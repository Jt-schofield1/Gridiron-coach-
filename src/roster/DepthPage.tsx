import { useLiveQuery } from 'dexie-react-hooks'
import { Reorder, motion } from 'motion/react'
import { useMemo, useState } from 'react'
import { AlertTriangle, GripVertical, RefreshCw } from 'lucide-react'
import { db } from '../data/db'
import { topLevel, type DepthChart, type Player, type Side } from '../data/types'
import { useApp } from '../app/store'
import { Button, Jersey, Segmented, spring } from '../ui/kit'
import { autoDepth } from './autoDepth'
import { useRole } from '../sync/useRole'
import { SIDE_LABEL, writableSides } from '../sync/roles'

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
  const [level, setLevel] = useState(topLevel(team.levels))
  const [side, setSide] = useState<Side>('O')
  const charts = useLiveQuery(() => db.depth.toArray(), []) ?? []
  const players = useLiveQuery(() => db.players.toArray(), []) ?? []
  const byId = useMemo(() => new Map(players.map((p) => [p.id, p])), [players])
  const levelCharts = charts.filter((c) => c.id.endsWith(`-${level}`))
  const chart = levelCharts.find((c) => c.side === side)
  const warn = conflicts(levelCharts, byId)
  const { role, can } = useRole()
  const editable = can('depth', side)
  const rebuildable = writableSides(role, 'depth')
  // Devices that can't read the roster (players) get names from the synced chart itself.
  const who = (id: string): Pick<Player, 'first' | 'last' | 'number' | 'status'> | undefined =>
    byId.get(id) ?? (chart?.names?.[id] ? { ...chart.names[id], status: 'active' } : undefined)

  const reorder = async (slot: string, ids: string[]) => {
    if (!chart || !editable) return
    await db.depth.put({ ...chart, slots: chart.slots.map((s) => (s.slot === slot ? { ...s, playerIds: ids } : s)) })
  }
  const rebuild = async () => { await db.depth.bulkPut(autoDepth(players, level).filter((c) => rebuildable.includes(c.side))) }

  return (
    <div className="mx-auto max-w-6xl p-5 md:p-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="font-display text-6xl">Depth chart</h1>
          <p className="text-muted">{editable ? 'Drag players to reorder. Starters are first.' : role === 'player' ? 'Starters are first.' : `Starters are first. Only the ${SIDE_LABEL[side].toLowerCase()} staff can reorder this side.`}</p></div>
        {rebuildable.length > 0 && <Button variant="line" onClick={rebuild}><RefreshCw size={18} />Rebuild from roster</Button>}
      </div>
      <div className="mt-6 flex flex-wrap items-center gap-6">
        <Segmented label="Side of the ball" value={side} onChange={setSide} options={SIDES} />
        {team.levels.length > 1 && <Segmented label="Level" value={level} onChange={setLevel} options={team.levels.map((l) => ({ id: l, label: <span className="capitalize">{l}</span> }))} />}
      </div>
      {warn.some((w) => w.kind === 'hurt') && (
        <motion.ul initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="mt-5 grid gap-1 border-l-8 border-ink bg-secondary p-4 text-on-secondary">
          {warn.filter((w) => w.kind === 'hurt').map((w, i) => <li key={i} className="flex items-center gap-2 font-semibold"><AlertTriangle size={18} className="shrink-0" />{w.msg}</li>)}
        </motion.ul>
      )}
      {warn.some((w) => w.kind === 'twoway') && (
        <details className="mt-3 border-b border-dashed border-line py-3">
          <summary className="min-h-6 cursor-pointer font-semibold">{warn.filter((w) => w.kind === 'twoway').length} two-way starters <span className="font-normal text-muted">(worth checking conditioning and backups)</span></summary>
          <ul className="mt-2 grid gap-1">{warn.filter((w) => w.kind === 'twoway').map((w, i) => <li key={i} className="text-sm">{w.msg}</li>)}</ul>
        </details>
      )}
      <div className="mt-6 grid gap-x-6 gap-y-7 sm:grid-cols-2 lg:grid-cols-3">
        {chart?.slots.map((s) => (
          <motion.section key={`${chart.id}-${s.slot}`} layout transition={spring} className="">
            <h2 className="mb-1 border-b-2 border-ink pb-1 font-display text-3xl">{s.slot}</h2>
            {s.playerIds.length === 0 && <p className="py-3 text-sm text-muted">Nobody listed. Add a position on the roster.</p>}
            <Reorder.Group axis="y" values={s.playerIds} onReorder={(ids) => reorder(s.slot, ids)} className="grid">
              {s.playerIds.map((id, i) => {
                const p = who(id); if (!p) return null
                return (
                  <Reorder.Item key={id} value={id} dragListener={editable}
                    className={`flex min-h-13 items-center gap-3 border-b border-line bg-bg py-1.5 ${editable ? 'cursor-grab touch-none active:cursor-grabbing' : ''}`} whileDrag={{ scale: 1.04, boxShadow: '8px 8px 0 var(--border)', zIndex: 5 }}>
                    {editable && <GripVertical size={16} className="text-muted" />}
                    <Jersey n={p.number} size="sm" tone={i === 0 ? 'primary' : 'quiet'} />
                    <span className={`flex-1 truncate ${i === 0 ? 'font-bold' : 'font-medium'}`}>{p.first} {p.last}</span>
                    <span className="text-xs text-muted">{['1st', '2nd', '3rd'][i]}</span>
                    {p.status !== 'active' && <span className="-skew-x-12 bg-secondary px-2 py-0.5 text-xs font-bold text-on-secondary capitalize">{p.status}</span>}
                  </Reorder.Item>
                )
              })}
            </Reorder.Group>
          </motion.section>
        ))}
      </div>
    </div>
  )
}
