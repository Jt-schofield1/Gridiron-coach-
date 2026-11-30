import { useLiveQuery } from 'dexie-react-hooks'
import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useState } from 'react'
import { Plus, Search, X } from 'lucide-react'
import { db, uid } from '../data/db'
import { topLevel, type Level, type Player } from '../data/types'
import { useApp } from '../app/store'
import { Button, Chip, Field, Group, inputCls, Jersey, Slab, Segmented, spring } from '../ui/kit'
import { useRole } from '../sync/useRole'

const STATUS: Player['status'][] = ['active', 'limited', 'injured', 'out']
const LV: Record<Level, string> = { middle: 'Middle school', freshman: 'Freshman', jv: 'JV', varsity: 'Varsity' }

export default function RosterPage() {
  const team = useApp((s) => s.team)!
  const players = useLiveQuery(() => db.players.toArray(), []) ?? []
  const [q, setQ] = useState('')
  const [level, setLevel] = useState<Level | 'all'>('all')
  const [edit, setEdit] = useState<Player | null>(null)
  const editable = useRole().can('player')
  const list = useMemo(() => players
    .filter((p) => level === 'all' || p.level === level)
    .filter((p) => `${p.first} ${p.last} ${p.number ?? ''} ${p.positions.join(' ')}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => (a.number ?? 999) - (b.number ?? 999)), [players, q, level])

  return (
    <div className="mx-auto max-w-5xl p-5 md:p-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="font-display text-6xl">Roster</h1><p className="text-muted">{players.length} players across {team.levels.length} level{team.levels.length > 1 ? 's' : ''}</p></div>
        {editable && <Slab onClick={() => setEdit({ id: '', first: '', last: '', positions: [], level: topLevel(team.levels), status: 'active' })}><Plus size={18} />Add player</Slab>}
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <div className="relative min-w-60 flex-1"><Search size={18} className="absolute top-1/2 left-0 -translate-y-1/2 text-muted" />
          <input aria-label="Search roster" className={`${inputCls} pl-7`} placeholder="Search name, number, position" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        {team.levels.length > 1 && <Segmented label="Level" value={level} onChange={setLevel} options={[{ id: 'all' as const, label: 'All' }, ...team.levels.map((l) => ({ id: l, label: LV[l] }))]} />}
      </div>
      <motion.ul layout className="mt-6 grid gap-x-8 border-t-2 border-ink sm:grid-cols-2">
        <AnimatePresence initial={false}>
          {list.map((p) => (
            <motion.li key={p.id} layout initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.97 }} transition={spring}>
              <button onClick={() => setEdit(p)} className="group flex w-full items-center gap-4 border-b border-line py-3 text-left">
                <Jersey n={p.number} layoutId={`num-${p.id}`} />
                <span className="min-w-0 flex-1"><span className="block truncate text-lg font-semibold group-hover:text-primary-text">{p.first} {p.last}</span>
                  <span className="text-sm text-muted">{p.positions.join(' / ') || 'No position'}{p.grade ? ` · Grade ${p.grade}` : ''}</span></span>
                {p.status !== 'active' && <span className="-skew-x-12 bg-secondary px-2.5 py-1 text-xs font-bold text-on-secondary capitalize">{p.status}</span>}
              </button>
            </motion.li>
          ))}
        </AnimatePresence>
      </motion.ul>
      <AnimatePresence>{edit && <PlayerSheet p={edit} levels={team.levels} readOnly={!editable} onClose={() => setEdit(null)} />}</AnimatePresence>
    </div>
  )
}

function PlayerSheet({ p, levels, readOnly, onClose }: { p: Player; levels: Level[]; readOnly: boolean; onClose: () => void }) {
  const [f, setF] = useState(p)
  const save = async () => { await db.players.put({ ...f, id: f.id || uid() }); onClose() }
  const del = async () => { if (f.id) await db.players.delete(f.id); onClose() }
  return (
    <motion.div className="fixed inset-0 z-30 flex items-end justify-center bg-black/40 sm:items-center" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
      <motion.div role="dialog" aria-label={readOnly ? 'Player' : 'Edit player'} onClick={(e) => e.stopPropagation()} initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }} transition={spring}
        className="cut w-full max-w-lg border-t-4 border-primary bg-surface p-7 shadow-2xl">
        <div className="mb-4 flex items-center gap-3">
          <Jersey n={f.number} size="lg" layoutId={p.id ? `num-${p.id}` : undefined} />
          <h2 className="flex-1 font-display text-4xl">{p.id ? `${p.first} ${p.last}` : 'New player'}</h2>
          <button aria-label="Close" onClick={onClose} className="grid size-11 place-items-center rounded-xl hover:bg-surface-2"><X /></button>
        </div>
        <fieldset disabled={readOnly} className="grid grid-cols-2 gap-3 disabled:opacity-90">
          <Field label="First"><input className={inputCls} value={f.first} onChange={(e) => setF({ ...f, first: e.target.value })} /></Field>
          <Field label="Last"><input className={inputCls} value={f.last} onChange={(e) => setF({ ...f, last: e.target.value })} /></Field>
          <Field label="Number"><input className={inputCls} inputMode="numeric" value={f.number ?? ''} onChange={(e) => setF({ ...f, number: e.target.value ? +e.target.value : undefined })} /></Field>
          <Field label="Grade"><input className={inputCls} inputMode="numeric" value={f.grade ?? ''} onChange={(e) => setF({ ...f, grade: e.target.value ? +e.target.value : undefined })} /></Field>
          <div className="col-span-2"><Field label="Positions" hint="First one is primary, e.g. QB/S"><input className={inputCls} value={f.positions.join('/')} onChange={(e) => setF({ ...f, positions: e.target.value.toUpperCase().split(/[/,\s]+/).filter(Boolean) })} /></Field></div>
          <div className="col-span-2"><Field label="Level"><select className={inputCls} value={f.level} onChange={(e) => setF({ ...f, level: e.target.value as Level })}>{levels.map((l) => <option key={l} value={l}>{LV[l]}</option>)}</select></Field></div>
          <div className="col-span-2"><Group label="Availability">
<div className="flex flex-wrap gap-2">{STATUS.map((s) => <Chip key={s} on={f.status === s} onClick={() => setF({ ...f, status: s })}><span className="capitalize">{s}</span></Chip>)}</div>
</Group></div>
        </fieldset>
        {readOnly
          ? <p className="mt-6 text-sm text-muted">Your role can view the roster. The head coach, position coaches and assistants keep it up to date.</p>
          : <div className="mt-6 flex justify-between">{p.id ? <Button variant="ghost" onClick={del}>Remove</Button> : <span />}<Slab onClick={save} disabled={!f.first && !f.last}>Save player</Slab></div>}
      </motion.div>
    </motion.div>
  )
}
