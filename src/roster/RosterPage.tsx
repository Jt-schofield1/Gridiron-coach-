import { useLiveQuery } from 'dexie-react-hooks'
import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { FileUp, Plus, Printer, Search, Upload, Users } from 'lucide-react'
import { db, uid } from '../data/db'
import type { Level, Player } from '../data/types'
import { defaultLevel } from '../data/level'
import { useApp } from '../app/store'
import { Button, Chip, Field, Group, inputCls, Jersey, pageCls, Slab, Segmented, spring, Toast, titleCls, type ToastMsg } from '../ui/kit'
import { useRole } from '../sync/useRole'
import { planImport, type ImportRow } from './importRoster'
import { Modal } from './Modal'
import { placeNewPlayers } from './autoDepth'

/** New players go straight onto their level's depth chart (bottom of their slot); nobody else moves. */
async function placeOnDepth(): Promise<boolean> {
  const [charts, players] = await Promise.all([db.depth.toArray(), db.players.toArray()])
  const changed = placeNewPlayers(charts, players)
  if (changed.length) await db.depth.bulkPut(changed)
  return changed.length > 0
}

const STATUS: Player['status'][] = ['active', 'limited', 'injured', 'out']
const LV: Record<Level, string> = { middle: 'Middle school', freshman: 'Freshman', jv: 'JV', varsity: 'Varsity' }
/** Order the position filter reads in: offense, defense, then specialists. */
const POS_ORDER = ['QB', 'RB', 'HB', 'FB', 'WR', 'TE', 'OL', 'C', 'G', 'T', 'DL', 'DE', 'DT', 'NT', 'LB', 'DB', 'CB', 'S', 'FS', 'SS', 'K', 'P', 'LS', 'ATH']
const posRank = (p: string) => { const i = POS_ORDER.indexOf(p); return i < 0 ? 99 : i }

export default function RosterPage() {
  const team = useApp((s) => s.team)!
  const players = useLiveQuery(() => db.players.toArray(), [])
  const [q, setQ] = useState('')
  const [level, setLevel] = useState<Level | 'all'>('all')
  const [pos, setPos] = useState<string | null>(null)
  const [status, setStatus] = useState<Player['status'] | 'all'>('all')
  const [edit, setEdit] = useState<Player | null>(null)
  const editable = useRole().can('player')
  const [importing, setImporting] = useState(false)
  const [toast, setToast] = useState<ToastMsg | null>(null)
  const clearToast = useCallback(() => setToast(null), [])
  const go = useNavigate()
  const all = useMemo(() => players ?? [], [players])
  const positions = useMemo(() => [...new Set(all.flatMap((p) => p.positions))].sort((a, b) => posRank(a) - posRank(b) || a.localeCompare(b)), [all])
  const list = useMemo(() => all
    .filter((p) => level === 'all' || p.level === level)
    .filter((p) => !pos || p.positions.includes(pos))
    .filter((p) => status === 'all' || p.status === status)
    .filter((p) => `${p.first} ${p.last} ${p.number ?? ''} ${p.positions.join(' ')}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => (a.number ?? 999) - (b.number ?? 999)), [all, q, level, pos, status])
  const filtered = q || level !== 'all' || pos || status !== 'all'
  const add = () => setEdit({ id: '', first: '', last: '', positions: [], level: defaultLevel(team.levels), status: 'active' })
  const count = (s: Player['status']) => all.filter((p) => p.status === s).length

  if (!players) return null
  return (
    <div className={pageCls}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className={titleCls}>Roster</h1>
          <p className="flex items-baseline gap-2 text-muted">
            <span className="font-jersey text-2xl text-ink">{all.length}</span>
            <span className="font-semibold">{all.length === 1 ? 'player' : 'players'}</span>
            {team.levels.length > 1 && <span>across {team.levels.length} levels</span>}
            {filtered && <span>({list.length} shown)</span>}
          </p>
        </div>
        {all.length > 0 && (
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="line" onClick={() => go(`/print/roster${level !== 'all' ? `?level=${level}` : team.levels.length > 1 ? '?level=all' : ''}`)} data-testid="print-roster"><Printer size={18} />Print</Button>
            {editable && <Button variant="line" onClick={() => setImporting(true)}><Upload size={18} />Import</Button>}
            {editable && <Slab onClick={add}><Plus size={18} />Add player</Slab>}
          </div>
        )}
      </div>

      {all.length === 0 ? (
        <div className="cut mt-8 border-t-4 border-primary bg-surface px-8 py-10" data-testid="roster-empty">
          <Users className="size-14 text-muted" strokeWidth={1.6} aria-hidden />
          <h2 className="mt-4 font-display text-5xl">Bring in your roster</h2>
          <p className="mt-2 max-w-lg text-muted">Paste it from Excel, Google Sheets or a Hudl export, or pick a CSV file. You check every row before anything is saved.</p>
          {editable && <div className="mt-6 flex flex-wrap items-center gap-4">
            <Slab onClick={() => setImporting(true)}><Upload size={18} />Import roster</Slab>
            <Button variant="line" onClick={add}><Plus size={18} />Add one player</Button>
          </div>}
        </div>
      ) : (
        <>
          <div className="mt-5 flex flex-wrap items-end gap-x-6 gap-y-3">
            <div className="relative min-w-60 flex-1"><Search size={18} className="pointer-events-none absolute top-1/2 left-0 -translate-y-1/2 text-muted" />
              <input type="search" aria-label="Search roster" className={`${inputCls} pl-7`} placeholder="Search name, number, position" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            {team.levels.length > 1 && <Segmented label="Level" value={level} onChange={setLevel} options={[{ id: 'all' as const, label: 'All' }, ...team.levels.map((l) => ({ id: l, label: LV[l] }))]} />}
          </div>
          <div className="mt-4 flex flex-wrap items-end gap-x-6 gap-y-3">
            <Segmented label="Availability" value={status} onChange={setStatus} options={[
              { id: 'all' as const, label: 'Everyone' },
              ...STATUS.map((s) => ({ id: s, label: <span className="capitalize">{s} <span className="font-jersey">{count(s)}</span></span> })),
            ]} />
          </div>
          {positions.length > 1 && (
            <div role="group" aria-label="Position filter" className="-mx-5 mt-4 flex gap-3 overflow-x-auto px-6 py-1 md:mx-0 md:flex-wrap md:px-1">
              {positions.map((p) => <Chip key={p} on={pos === p} onClick={() => setPos((cur) => (cur === p ? null : p))}>{p}</Chip>)}
            </div>
          )}
          <motion.ul layout className="mt-6 grid gap-x-8 border-t-2 border-ink sm:grid-cols-2" data-testid="roster-list">
            <AnimatePresence initial={false}>
              {list.map((p) => (
                <motion.li key={p.id} layout initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.97 }} transition={spring} className="min-w-0">
                  <button type="button" onClick={() => setEdit(p)} className="group flex min-h-16 w-full items-center gap-4 border-b border-line py-3 text-left">
                    <Jersey n={p.number} layoutId={`num-${p.id}`} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-lg font-semibold group-hover:text-primary-text">{p.first} {p.last}</span>
                      <span className="flex flex-wrap gap-x-3 text-sm text-muted">
                        <span className="font-semibold text-ink">{p.positions.join('/') || 'No position'}</span>
                        {p.grade !== undefined && <span>Grade {p.grade}</span>}
                        {team.levels.length > 1 && <span>{LV[p.level]}</span>}
                      </span>
                    </span>
                    {p.status !== 'active' && <span className="status-tag">{p.status}</span>}
                  </button>
                </motion.li>
              ))}
            </AnimatePresence>
          </motion.ul>
          {list.length === 0 && (
            <p className="mt-10 text-center text-muted">Nobody matches. <button type="button" className="min-h-11 font-semibold text-primary-text underline"
              onClick={() => { setQ(''); setLevel('all'); setPos(null); setStatus('all') }}>Clear filters</button></p>
          )}
        </>
      )}

      <AnimatePresence>
        {edit && <PlayerSheet key="edit" p={edit} all={all} levels={team.levels} readOnly={!editable} onClose={() => setEdit(null)} onDone={setToast} />}
        {importing && <ImportSheet key="import" existing={all} levels={team.levels} onClose={() => setImporting(false)}
          onDone={(text) => { setImporting(false); setToast({ text, action: { label: 'See depth chart', run: () => go('/depth') } }) }} />}
      </AnimatePresence>
      <Toast msg={toast} onDone={clearToast} ms={6000} testId="roster-toast" />
    </div>
  )
}

function PlayerSheet({ p, all, levels, readOnly, onClose, onDone }: {
  p: Player; all: Player[]; levels: Level[]; readOnly: boolean; onClose: () => void; onDone: (t: ToastMsg) => void
}) {
  const [f, setF] = useState(p)
  const name = (x: Pick<Player, 'first' | 'last'>) => `${x.first} ${x.last}`.trim()
  const save = async () => {
    const row = { ...f, first: f.first.trim(), last: f.last.trim(), id: f.id || uid() }
    await db.players.put(row)
    const placed = !p.id && await placeOnDepth()
    onClose()
    onDone({ text: p.id ? `Saved ${name(row)}` : `Added ${name(row)}${placed ? ' to the roster and the depth chart' : ''}` })
  }
  const del = async () => {
    if (!f.id) return onClose()
    await db.players.delete(f.id)
    onClose()
    // Depth charts keep the id, so Undo puts the player back exactly where they were listed.
    onDone({ text: `Removed ${name(p)}`, action: { label: 'Undo', run: () => void db.players.put(p) } })
  }
  // Two kids in the same jersey on the same level is usually a typo (or a hand-me-down jersey worth knowing about).
  const twin = f.number === undefined ? undefined : all.find((x) => x.id !== f.id && x.level === f.level && x.number === f.number)
  const title = p.id ? name(p) : 'New player'
  return (
    <Modal title={title} onClose={onClose} testId="player-dialog"
      heading={<><Jersey n={f.number} size="lg" layoutId={p.id ? `num-${p.id}` : undefined} /><h2 className="min-w-0 flex-1 line-clamp-2 font-display text-4xl leading-[.95] [overflow-wrap:anywhere]">{title}</h2></>}
      footer={readOnly
        ? <p className="text-sm text-muted">Your role can view the roster. The head coach, position coaches and assistants keep it up to date.</p>
        : <>{p.id ? <Button variant="ghost" onClick={del}>Remove from roster</Button> : <span />}<Slab onClick={save} disabled={!f.first.trim() && !f.last.trim()}>{p.id ? 'Save' : 'Add player'}</Slab></>}>
      <fieldset disabled={readOnly} className="grid grid-cols-2 gap-3 disabled:opacity-90">
        <Field label="First name"><input autoFocus={!p.id} className={inputCls} value={f.first} onChange={(e) => setF({ ...f, first: e.target.value })} /></Field>
        <Field label="Last name"><input className={inputCls} value={f.last} onChange={(e) => setF({ ...f, last: e.target.value })} /></Field>
        <Field label="Number" hint={twin ? `${name(twin)} also wears ${twin.number}` : undefined}><input className={inputCls} inputMode="numeric" value={f.number ?? ''}
          onChange={(e) => { const v = e.target.value.replace(/\D/g, '').slice(0, 2); setF({ ...f, number: v ? +v : undefined }) }} /></Field>
        <Field label="Grade"><input className={inputCls} inputMode="numeric" value={f.grade ?? ''} onChange={(e) => { const v = e.target.value.replace(/\D/g, '').slice(0, 2); setF({ ...f, grade: v ? +v : undefined }) }} /></Field>
        <div className="col-span-2"><Field label="Positions" hint="First one is primary, e.g. QB/S"><input className={inputCls} value={f.positions.join('/')} onChange={(e) => setF({ ...f, positions: e.target.value.toUpperCase().split(/[/,\s]+/).filter(Boolean) })} /></Field></div>
        <div className="col-span-2"><Field label="Level"><select className={inputCls} value={f.level} onChange={(e) => setF({ ...f, level: e.target.value as Level })}>{levels.map((l) => <option key={l} value={l}>{LV[l]}</option>)}</select></Field></div>
        <div className="col-span-2"><Group label="Availability">
          <div className="flex flex-wrap gap-2">{STATUS.map((s) => <Chip key={s} on={f.status === s} onClick={() => setF({ ...f, status: s })}><span className="capitalize">{s}</span></Chip>)}</div>
        </Group></div>
      </fieldset>
    </Modal>
  )
}

const KIND_LABEL: Record<ImportRow['kind'], string> = { new: 'New', update: 'Update', same: 'No change' }

/** Paste or pick a CSV, check the preview, then add new players and merge matches. Nothing else changes. */
function ImportSheet({ existing, levels, onClose, onDone }: { existing: Player[]; levels: Level[]; onClose: () => void; onDone: (msg: string) => void }) {
  const [text, setText] = useState('')
  const [fileName, setFileName] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const rows = useMemo(() => planImport(text, existing, levels, uid), [text, existing, levels])
  const adds = rows.filter((r) => r.kind === 'new').length
  const updates = rows.filter((r) => r.kind === 'update').length
  const writes = adds + updates
  const pick = async (f: File | undefined) => {
    if (!f) return
    setFileName(f.name)
    setText(await f.text())
  }
  const commit = async () => {
    setBusy(true)
    await db.players.bulkPut(rows.filter((r) => r.kind !== 'same').map((r) => r.player))
    const placed = await placeOnDepth()
    const parts = [adds && `Added ${adds}`, updates && `updated ${updates}`].filter(Boolean).join(' and ')
    onDone(`${parts}. ${placed ? 'New players are at the bottom of the depth chart.' : 'The depth chart order is unchanged.'}`)
  }
  const label = [adds && `Add ${adds}`, updates && `update ${updates}`].filter(Boolean).join(', ')
  return (
    <Modal title="Import roster" onClose={onClose} wide testId="import-dialog"
      footer={<>
        <span className="text-sm text-muted" aria-live="polite">
          {rows.length ? `${rows.length} row${rows.length === 1 ? '' : 's'} read` : 'Nothing read yet'}
        </span>
        <Slab onClick={commit} disabled={!writes || busy} data-testid="import-commit">{writes ? label.charAt(0).toUpperCase() + label.slice(1) : 'Nothing to import'}</Slab>
      </>}>
      <p className="text-muted">One player per line. Columns can be in any order; a header row like <span className="font-semibold text-ink"># First Last Pos Grade</span> helps. Players already on the roster are matched by name and number and updated, not duplicated.</p>
      <label className="mt-4 block">
        <span className="mb-1.5 block font-semibold">Paste from a spreadsheet</span>
        <textarea value={text} onChange={(e) => { setText(e.target.value); setFileName(null) }} rows={6} spellCheck={false}
          placeholder={'#\tFirst\tLast\tPos\tGrade\n7\tMarcus\tHill\tQB/S\t11'}
          className="w-full resize-y rounded-sm border-2 border-line bg-bg p-3 font-medium outline-none focus:border-primary-ui" />
      </label>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <input ref={file} type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = '' }} data-testid="import-file" />
        <Button variant="soft" onClick={() => file.current?.click()}><FileUp size={18} />Choose a CSV file</Button>
        {fileName && <span className="text-sm text-muted">{fileName}</span>}
      </div>

      {rows.length > 0 && (
        <div className="mt-6">
          <div className="flex flex-wrap items-baseline gap-x-4">
            <h3 className="font-display text-2xl">Preview</h3>
            <p className="font-semibold text-muted">
              <span className="text-ink">{adds}</span> new, <span className="text-ink">{updates}</span> to update{rows.length - writes > 0 && <>, {rows.length - writes} unchanged</>}
            </p>
          </div>
          <ul className="mt-2 border-t-2 border-ink" data-testid="import-preview">
            {rows.map((r, i) => (
              <li key={i} className="flex min-w-0 items-center gap-3 border-b border-line py-2">
                <Jersey n={r.player.number} size="sm" tone={r.kind === 'new' ? 'primary' : 'quiet'} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{r.player.first} {r.player.last}</span>
                  <span className="flex flex-wrap gap-x-3 text-sm text-muted">
                    <span>{r.player.positions.join('/') || 'No position'}</span>
                    {r.player.grade !== undefined && <span>Grade {r.player.grade}</span>}
                    {r.kind === 'update' && <span className="text-ink">Changes {r.changes.join(', ')}</span>}
                  </span>
                </span>
                <span className={`shrink-0 px-2 py-0.5 text-xs font-bold ${r.kind === 'new' ? 'bg-primary-soft text-on-primary-soft' : r.kind === 'update' ? 'bg-surface-2 text-ink' : 'text-muted'}`}>{KIND_LABEL[r.kind]}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  )
}
