import { lazy, Suspense, useState } from 'react'
import { useReducedMotion } from 'motion/react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useNavigate, useSearchParams } from 'react-router'
import { db } from '../data/db'
import { useApp } from '../app/store'
import { Segmented } from '../ui/kit'

const Sim3DPage = lazy(() => import('./Sim3DPage'))

/** /sim?play=<id>&vs=<id>: runs a saved play in 3D against a saved (or default) look. */
export default function SimRoute() {
  const [q, setQ] = useSearchParams()
  const nav = useNavigate()
  const team = useApp((s) => s.team)
  // Reduced motion: don't start moving on its own; the coach presses Play.
  const reduce = useReducedMotion()
  const plays = useLiveQuery(() => db.plays.toArray(), [])
  // Local state answers the tap immediately; the URL follows so the choice survives a reload.
  // (Router updates run as transitions, which a busy 3D render loop can hold back for seconds.)
  const [picked, setPicked] = useState(() => q.get('play'))
  const pick = (id: string) => { setPicked(id); setQ({ play: id }, { replace: true }) }
  if (!plays) return null
  const offense = plays.filter((p) => p.side === 'O')
  const defense = plays.filter((p) => p.side === 'D')
  const play = plays.find((p) => p.id === picked) ?? offense[0] ?? plays[0]
  if (!play) return (
    <div className="mx-auto max-w-xl p-10">
      <h1 className="font-display text-5xl">No plays yet</h1>
      <p className="mt-2 text-muted">Draw a play in the Playbook, then run it here in 3D.</p>
    </div>
  )
  const pool = play.side === 'D' ? offense : defense
  const opposing = pool.find((p) => p.id === q.get('vs')) ?? pool[0]
  return (
    <div className="flex h-full flex-col">
      {offense.length + defense.length > 1 && (
        <div className="overflow-x-auto bg-surface px-4 py-2">
          <Segmented label="Play to run" value={play.id} onChange={pick}
            options={plays.filter((p) => p.side !== 'ST').slice(0, 12).map((p) => ({ id: p.id, label: p.name }))} />
        </div>
      )}
      <div className="relative min-h-0 flex-1">
        {/* Keyed boundary: switching plays shows the fallback at once instead of the router
            transition holding the old play on screen while the new scene loads. */}
        <Suspense key={play.id + (opposing?.id ?? '')} fallback={<p className="p-10 font-display text-3xl text-muted">Building the stadium…</p>}>
          <Sim3DPage autoPlay={!reduce} play={play} opposing={opposing} teamName={team?.mascot || team?.school} onClose={() => nav(-1)} />
        </Suspense>
      </div>
    </div>
  )
}
