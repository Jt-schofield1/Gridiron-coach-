import { useLiveQuery } from 'dexie-react-hooks'
import { Reorder, motion } from 'motion/react'
import { useMemo, useState } from 'react'
import { AlertTriangle, GripVertical, RefreshCw } from 'lucide-react'
import { db } from '../data/db'
import { topLevel, type DepthChart, type Player, type Side } from '../data/types'
import { useApp } from '../app/store'
import { Button, Chip, spring } from '../ui/kit'
import { autoDepth } from './autoDepth'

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

  const reorder = async (slot: string, ids: string[]) => {
    if (!chart) return
    await db.depth.put({ ...chart, slots: chart.slots.map((s) => (s.slot === slot ? { ...s, playerIds: ids } : s)) })
  }
  const rebuild = async () => { await db.depth.bulkPut(autoDepth(players, level)) }

  return (
    <div className="mx-auto max-w-6xl p-5 md:p-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="font-display text-4xl font-bold">Depth chart</h1><p className="text-muted">Drag players to reorder. Starters are first.</p></div>
        <Button variant="soft" onClick={rebuild}><RefreshCw size={18} />Rebuild from roster</Button>
      </div>
      <div className="mt-5 flex flex-wrap gap-2">
        {SIDES.map((s) => <Chip key={s.id} on={side === s.id} onClick={() => setSide(s.id)}>{s.label}</Chip>)}
        {team.levels.length > 1 && <span className="mx-2 w-px bg-line" />}
        {team.levels.length > 1 && team.levels.map((l) => <Chip key={l} on={level === l} onClick={() => setLevel(l)}><span className="capitalize">{l}</span></Chip>)}
      </div>
      {warn.some((w) => w.kind === 'hurt') && (
        <motion.ul initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="mt-4 grid gap-1 rounded-2xl bg-secondary p-4 text-on-secondary">
          {warn.filter((w) => w.kind === 'hurt').map((w, i) => <li key={i} className="flex items-center gap-2 font-semibold"><AlertTriangle size={18} className="shrink-0" />{w.msg}</li>)}
        </motion.ul>
      )}
      {warn.some((w) => w.kind === 'twoway') && (
        <details className="mt-3 rounded-2xl border border-line bg-surface p-4">
          <summary className="min-h-6 cursor-pointer font-semibold">{warn.filter((w) => w.kind === 'twoway').length} two-way starters <span className="font-normal text-muted">· check conditioning and backups</span></summary>
          <ul className="mt-2 grid gap-1">{warn.filter((w) => w.kind === 'twoway').map((w, i) => <li key={i} className="text-sm">{w.msg}</li>)}</ul>
        </details>
      )}
      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {chart?.slots.map((s) => (
          <motion.section key={`${chart.id}-${s.slot}`} layout transition={spring} className="rounded-2xl border border-line bg-surface p-3">
            <h2 className="mb-2 font-display text-xl font-bold">{s.slot}</h2>
            {s.playerIds.length === 0 && <p className="py-3 text-sm text-muted">Nobody listed. Add a position on the roster.</p>}
            <Reorder.Group axis="y" values={s.playerIds} onReorder={(ids) => reorder(s.slot, ids)} className="grid gap-1.5">
              {s.playerIds.map((id, i) => {
                const p = byId.get(id); if (!p) return null
                return (
                  <Reorder.Item key={id} value={id} className="flex min-h-12 cursor-grab touch-none items-center gap-2 rounded-xl bg-surface-2 px-2 active:cursor-grabbing" whileDrag={{ scale: 1.03, boxShadow: '0 10px 30px -10px rgb(0 0 0 / .35)' }}>
                    <GripVertical size={16} className="text-muted" />
                    <span className={`grid size-8 place-items-center rounded-lg text-sm font-bold ${i === 0 ? 'bg-primary text-on-primary' : 'bg-surface text-ink'}`}>{p.number ?? '–'}</span>
                    <span className="flex-1 truncate font-medium">{p.first} {p.last}</span>
                    <span className="text-xs text-muted">{['1st', '2nd', '3rd'][i]}</span>
                    {p.status !== 'active' && <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-bold text-on-secondary capitalize">{p.status}</span>}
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
