/**
 * Bring plays in: paste a call sheet (each line becomes a real play), photos of drawn plays
 * (one play per photo, ready to trace), or a play file from another coach / device.
 */
import { AnimatePresence, motion } from 'motion/react'
import { Check, FileUp, ImagePlus, Share2 } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { db, uid } from '../data/db'
import { Button, Field, Segmented, Slab, inputCls, spring } from '../ui/kit'
import type { Play, Side } from './model'
import { PlayDiagram } from './PlayDiagram'
import { Sheet } from './Sheet'
import { parseCall, splitCalls, type ParsedCall } from './calls'
import { BLANK, formationsFor, newPlay, nextCallNumber } from './plays'
import { photoToBackdrop } from './Backdrop'
import { prepareImport, readPlayFile, toPlayFile } from './playfile'
import { SCHEMES } from './formations'

type Tab = 'calls' | 'photos' | 'file'
const SIDE_LABEL: Record<Side, string> = { O: 'Offense', D: 'Defense', ST: 'Special teams' }

const EXAMPLE = `1 Gun Trips Rt Mesh
2 I Right Power Left
3 Doubles 4 Verts
4 Pistol Inside Zone
12 Trips Lt Stick
4-3 Cover 3
Fire zone`

export function ImportSheet({ plays, sides, team, onClose, onDone }: {
  plays: Play[]; sides: Side[]; team: { offense?: string }
  onClose: () => void
  /** added plays; `open` = a play to open in the editor right away */
  onDone: (added: Play[], open?: Play) => void
}) {
  const [tab, setTab] = useState<Tab>('calls')
  return (
    <Sheet title="Import plays" onClose={onClose} wide>
      <Segmented label="Import from" value={tab} onChange={setTab}
        options={[{ id: 'calls', label: 'Call list' }, { id: 'photos', label: 'Photos' }, { id: 'file', label: 'Play file' }]} />
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={tab} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={spring} className="mt-5">
          {tab === 'calls' ? <CallsTab plays={plays} sides={sides} onDone={onDone} />
            : tab === 'photos' ? <PhotosTab plays={plays} sides={sides} team={team} onDone={onDone} />
              : <FileTab plays={plays} sides={sides} onDone={onDone} />}
        </motion.div>
      </AnimatePresence>
    </Sheet>
  )
}

// ---------------------------------------------------------------- call list

function CallsTab({ plays, sides, onDone }: { plays: Play[]; sides: Side[]; onDone: (added: Play[]) => void }) {
  const [text, setText] = useState('')
  const [off, setOff] = useState<Set<number>>(new Set())
  const rows = useMemo(() => splitCalls(text).map(parseCall).filter((r): r is ParsedCall => !!r), [text])
  const allowed = (r: ParsedCall) => r.kind !== 'unknown' && sides.includes(r.play.side)
  const chosen = rows.filter((r, i) => allowed(r) && !off.has(i))
  const go = async () => {
    const taken: Pick<Play, 'callNumber'>[] = [...plays]
    const now = Date.now()
    const added: Play[] = chosen.map((r, k) => {
      if (r.kind === 'unknown') throw new Error('unreachable')
      const used = new Set(taken.map((x) => x.callNumber))
      const callNumber = r.callNumber !== undefined && !used.has(r.callNumber) ? r.callNumber : nextCallNumber(taken)
      taken.push({ callNumber })
      return { ...structuredClone(r.play), id: uid(), callNumber, tags: [...r.play.tags, 'imported'], createdAt: now + k, updatedAt: now + k }
    })
    await db.plays.bulkPut(added)
    onDone(added)
  }
  return (
    <div>
      <Field label="Paste or type your calls, one per line" hint="A number at the start becomes the wristband number. Formation, concept and direction are read the way coaches write them: Trips Rt, I Right Power Left, 4 Verts, Cover 3.">
        <textarea className={`${inputCls} min-h-36 py-2.5 font-mono text-base`} value={text} placeholder={EXAMPLE} data-testid="calls-input"
          onChange={(e) => { setText(e.target.value); setOff(new Set()) }} spellCheck={false} />
      </Field>
      {!text && <Button variant="ghost" className="mt-2 text-sm" onClick={() => setText(EXAMPLE)}>Try an example list</Button>}
      {rows.length > 0 && (
        <ul className="mt-5 border-t border-line" data-testid="calls-preview">
          {rows.map((r, i) => {
            const ok = allowed(r)
            const on = ok && !off.has(i)
            return (
              <li key={`${i}-${r.line}`} className="flex items-center gap-3 border-b border-line py-2" data-kind={r.kind}>
                <button type="button" role="checkbox" aria-checked={on} disabled={!ok} aria-label={`Import ${r.line}`}
                  onClick={() => setOff((s) => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n })}
                  className={`grid size-11 shrink-0 place-items-center border-2 ${on ? 'border-primary bg-primary text-on-primary' : 'border-line'} disabled:opacity-30`}>
                  {on && <Check className="size-5" />}
                </button>
                <div className="aspect-[16/10] w-28 shrink-0 border border-line bg-surface-2">
                  {r.kind !== 'unknown' && <PlayDiagram play={r.play} view="fit" aspect={1.6} weight={1.5} labels={false} className="size-full" aria-hidden="true" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    {r.callNumber !== undefined && <span className="font-jersey text-xl">{r.callNumber}</span>}
                    <span className="font-display truncate text-xl">{r.kind === 'unknown' ? r.line : r.play.name}</span>
                  </div>
                  <p className={`text-sm ${r.kind === 'play' ? 'text-muted' : 'font-semibold text-secondary-text'}`}>
                    {r.kind === 'play'
                      ? [SIDE_LABEL[r.play.side], r.play.formation, r.play.concept, r.note].filter(Boolean).join(' · ')
                      : r.note}
                    {r.kind !== 'unknown' && !sides.includes(r.play.side) && ` · only the ${SIDE_LABEL[r.play.side].toLowerCase()} staff can add this`}
                  </p>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      <div className="mt-5 flex flex-wrap items-center gap-4">
        <Slab onClick={() => void go()} disabled={!chosen.length} data-testid="import-calls">Add {chosen.length || ''} play{chosen.length === 1 ? '' : 's'}</Slab>
        {rows.length > 0 && <span className="text-sm text-muted">{rows.filter((r) => r.kind === 'play').length} fully drawn, {rows.filter((r) => r.kind === 'formation').length} set up to draw, {rows.filter((r) => r.kind === 'unknown').length} not recognized</span>}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- photos

function PhotosTab({ plays, sides, team, onDone }: { plays: Play[]; sides: Side[]; team: { offense?: string }; onDone: (added: Play[], open?: Play) => void }) {
  const [side, setSide] = useState<Side>(sides[0] ?? 'O')
  const options = formationsFor(side)
  const scheme = SCHEMES.offense.find((s) => s.id === team.offense)
  const [formation, setFormation] = useState<string>(() => (side === 'O' && scheme?.formations[0]) || options[0])
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const go = async (files: File[]) => {
    if (!files.length) return
    setErr(null)
    const taken: Pick<Play, 'callNumber'>[] = [...plays]
    const added: Play[] = []
    try {
      for (const [k, f] of files.entries()) {
        setBusy(`Reading photo ${k + 1} of ${files.length}`)
        const p = newPlay(side, formation, taken, Date.now() + k)
        p.name = f.name.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').trim() || p.name
        p.tags = ['imported', 'to trace']
        taken.push(p)
        const bd = await photoToBackdrop(f, p.id)
        await db.transaction('rw', db.plays, db.backdrops, async () => { await db.plays.put(p); await db.backdrops.put(bd) })
        added.push(p)
      }
      onDone(added, added[0])
    } catch (e) {
      console.error(e)
      setErr("Couldn't read that photo. Try a JPEG or PNG, or a screenshot of it.")
      if (added.length) onDone(added, added[0])
    } finally { setBusy(null) }
  }
  return (
    <div>
      <p className="max-w-prose">Snap or pick photos of plays you have drawn: a notebook, whiteboard, old playbook page or a screenshot of a PDF. Each photo becomes a play with the picture under the field. Line it up, then tap each player and pick his route.</p>
      <div className="mt-5 flex flex-wrap gap-x-8 gap-y-4">
        {sides.length > 1 && <Field label="Side of the ball"><Segmented label="Side" value={side} onChange={(s) => { setSide(s); setFormation(formationsFor(s)[0]) }}
          options={sides.map((s) => ({ id: s, label: SIDE_LABEL[s] }))} /></Field>}
        <Field label={`Start each play from`}>
          <select className={`${inputCls} min-w-56 appearance-none`} value={formation} onChange={(e) => setFormation(e.target.value)} aria-label="Starting formation">
            {options.map((f) => <option key={f} value={f}>{f === BLANK ? 'Blank field' : f}</option>)}
          </select>
        </Field>
      </div>
      <input ref={input} type="file" accept="image/*" multiple className="sr-only" aria-label="Choose photos of plays" data-testid="photos-input"
        onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; void go(fs) }} />
      <div className="mt-6 flex flex-wrap items-center gap-4">
        <Slab onClick={() => input.current?.click()} disabled={!!busy}><ImagePlus className="size-5" />{busy ?? 'Choose photos'}</Slab>
        <span className="text-sm text-muted">On an iPad this can open the camera.</span>
      </div>
      {err && <p className="mt-3 font-semibold text-secondary-text">{err}</p>}
    </div>
  )
}

// ---------------------------------------------------------------- play file

function FileTab({ plays, sides, onDone }: { plays: Play[]; sides: Side[]; onDone: (added: Play[]) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [found, setFound] = useState<Play[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [shared, setShared] = useState<string | null>(null)
  const open = async (f?: File) => {
    if (!f) return
    setErr(null); setFound(null)
    try { setFound(readPlayFile(await f.text())) } catch (e) { setErr((e as Error).message) }
  }
  const usable = found?.filter((p) => sides.includes(p.side)) ?? []
  const add = async () => {
    const added = prepareImport(usable, plays)
    await db.plays.bulkPut(added)
    onDone(added)
  }
  const save = async () => {
    const blob = new Blob([toPlayFile(plays)], { type: 'application/json' })
    const name = `playbook-${new Date().toISOString().slice(0, 10)}.json`
    const file = new File([blob], name, { type: 'application/json' })
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'Playbook' }); setShared('Shared.'); return } catch { /* cancelled: fall back to a download */ }
    }
    const url = URL.createObjectURL(blob)
    const a = Object.assign(document.createElement('a'), { href: url, download: name })
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    setShared(`Saved ${name}.`)
  }
  return (
    <div className="grid gap-8 md:grid-cols-2">
      <div>
        <h3 className="font-display text-3xl">Open a play file</h3>
        <p className="mt-1 text-muted">A file another coach sent you, or a backup. Nothing in your playbook is replaced.</p>
        <input ref={input} type="file" accept=".json,application/json" className="sr-only" aria-label="Choose a play file" data-testid="file-input"
          onChange={(e) => { void open(e.target.files?.[0]); e.target.value = '' }} />
        <Button variant="line" className="mt-4" onClick={() => input.current?.click()}><FileUp className="size-5" />Choose file</Button>
        {err && <p className="mt-3 font-semibold text-secondary-text">{err}</p>}
        {found && (
          <div className="mt-4" data-testid="file-found">
            <p className="font-semibold">{found.length} play{found.length === 1 ? '' : 's'} in this file{usable.length !== found.length ? `, ${usable.length} you can add` : ''}.</p>
            <Slab className="mt-3" onClick={() => void add()} disabled={!usable.length} data-testid="import-file">Add {usable.length} play{usable.length === 1 ? '' : 's'}</Slab>
          </div>
        )}
      </div>
      <div>
        <h3 className="font-display text-3xl">Save your playbook</h3>
        <p className="mt-1 text-muted">All {plays.length} plays in one file you own: send it to another coach or keep it as a backup.</p>
        <Button variant="line" className="mt-4" onClick={() => void save()} disabled={!plays.length}><Share2 className="size-5" />Save play file</Button>
        {shared && <p className="mt-3 text-sm text-muted">{shared}</p>}
      </div>
    </div>
  )
}
