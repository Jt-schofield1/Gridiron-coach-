import { Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import type { DepthChart, Player, Side } from '../data/types'
import { Jersey, inputCls } from '../ui/kit'
import { Modal } from './Modal'
import { listingText, pickerRows, type PickRow } from './pick'
import { ordinal } from './order'

/**
 * Pick a player for one depth-chart slot. Big rows for a finger, search by name or number, the
 * players who play the position first, and each row says where else he's already listed.
 * Someone already in the slot shows but can't be picked again.
 */
export function AddToSlot({ slot, side, level, players, charts, onPick, onClose }: {
  slot: string; side: Side; level: string; players: Player[]; charts: DepthChart[]
  onPick: (p: Player) => void; onClose: () => void
}) {
  const [q, setQ] = useState('')
  const input = useRef<HTMLInputElement>(null)
  // A keyboard is a tap away on a laptop; on an iPad the on-screen keyboard would cover half the list.
  useEffect(() => { if (window.matchMedia('(pointer: fine)').matches) input.current?.focus() }, [])
  const { fits, rest } = useMemo(() => pickerRows(players, charts, side, slot, level, q), [players, charts, side, slot, level, q])
  const inLevel = players.some((p) => p.level === level)
  const none = !fits.length && !rest.length
  return (
    <Modal title={`Add a player to ${slot}`} heading={<h2 className="min-w-0 flex-1 truncate font-display text-4xl">Add to {slot}</h2>} onClose={onClose} testId="add-to-slot">
      <label className="relative block">
        <Search className="pointer-events-none absolute left-0.5 top-1/2 size-5 -translate-y-1/2 text-muted" aria-hidden />
        <input ref={input} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or number"
          aria-label="Search players by name or number" className={`${inputCls} pl-8`} enterKeyHint="search" autoComplete="off"
          // Esc closes the picker in one press (a search field would otherwise spend it clearing the text)
          onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onClose() } }} />
      </label>
      {none && (
        <p className="py-6 text-muted">
          {inLevel ? <>Nobody matches “{q.trim()}”. </> : 'Nobody on the roster at this level yet. '}
          <Link to="/roster" className="inline-flex min-h-11 items-center font-semibold text-primary-text underline underline-offset-4">Add a player on the Roster</Link>
        </p>
      )}
        {fits.length > 0 && <Group title={`Plays ${slot.replace(/ \((L|R)\)$/, '')}`} rows={fits} slot={slot} onPick={onPick} />}
        {rest.length > 0 && <Group title={fits.length ? 'Everyone else' : 'Players'} rows={rest} slot={slot} onPick={onPick} />}
    </Modal>
  )
}

function Group({ title, rows, slot, onPick }: { title: string; rows: PickRow[]; slot: string; onPick: (p: Player) => void }) {
  return (
    <section className="mt-5">
      <h3 className="border-b-2 border-ink pb-1 font-display text-2xl">{title}</h3>
      <ul>
        {rows.map((r) => {
          const p = r.player
          const name = `${p.first} ${p.last}`.trim()
          const also = r.others.length ? `Listed at ${listingText(r.others)}` : 'Not on the depth chart yet'
          return (
            <li key={p.id} className="border-b border-line">
              <button type="button" disabled={r.inSlot} onClick={() => onPick(p)} data-testid="pick-player"
                aria-label={r.inSlot ? `${name}, already at ${slot}` : `Add ${name} at ${slot}. ${also}`}
                className="flex min-h-15 w-full items-center gap-3 py-2 text-left transition-colors hover:bg-surface-2 disabled:cursor-default disabled:hover:bg-transparent">
                <Jersey n={p.number} size="sm" tone={r.inSlot ? 'quiet' : 'primary'} />
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 items-baseline gap-2">
                    <span className={`truncate font-semibold ${r.inSlot ? 'text-muted' : ''}`}>{name}</span>
                    <span className="shrink-0 text-sm font-semibold text-muted">{p.positions.join(', ')}</span>
                  </span>
                  <span className="block truncate text-sm text-muted">{r.inSlot ? `Already ${ordinal(r.slotRank)} at ${slot}` : also}</span>
                </span>
                {p.status !== 'active' && <span className="status-tag">{p.status}</span>}
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
