/**
 * "Run it against": picks the defense an offensive play is simulated against, as a library call
 * (front x coverage x pressure) or the saved defensive play the route handed in.
 */
import type { DefenseCall } from '../playbook/model'
import { COVERAGES, FRONTS, PRESSURES, SCHEME_DEFAULT_CALL } from '../playbook/library'
import { Chip, Panel, Segmented } from '../ui/kit'

/** The team's base defense from onboarding (team.defense scheme id), or 4-3 Cover 3. */
export function baseCall(scheme?: string | null): DefenseCall {
  return { ...(SCHEME_DEFAULT_CALL[scheme ?? ''] ?? SCHEME_DEFAULT_CALL['43']) }
}

export function DefensePicker({ call, onChange, savedName, onSaved, baseScheme }: {
  /** null = the saved defensive play */
  call: DefenseCall | null
  onChange: (c: DefenseCall) => void
  savedName?: string
  onSaved?: () => void
  /** team.defense scheme id from onboarding */
  baseScheme?: string | null
}) {
  const cur = call ?? baseCall(baseScheme)
  const set = (patch: Partial<DefenseCall>) => onChange({ ...cur, ...patch })
  const forced = PRESSURES.find((p) => p.id === cur.pressure)?.forces
  const forcedName = forced && !['c0', 'c1r'].includes(cur.coverage) && forced !== cur.coverage ? COVERAGES.find((c) => c.id === forced)?.name : null
  return (
    <Panel cut className="pointer-events-auto max-h-full w-[36rem] max-w-full overflow-y-auto p-4 shadow-xl" data-testid="defense-picker">
      <div className="font-display text-2xl">Run it against</div>
      <p className="text-sm text-muted">Every defender plays his rule for the call. The sim shows assignments, not a promise of how the play turns out.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Chip on={!!call && sameCall(call, baseCall(baseScheme))} onClick={() => onChange(baseCall(baseScheme))}>Our base defense</Chip>
        {savedName && onSaved && <Chip on={!call} onClick={onSaved}>Saved: {savedName}</Chip>}
      </div>
      <div className="mt-3 space-y-2">
        <Row title="Front"><Segmented label="Front" value={call ? cur.front : ''} onChange={(front) => set({ front })} options={FRONTS.map((f) => ({ id: f.id, label: f.name }))} /></Row>
        <Row title="Coverage"><Segmented label="Coverage" value={call ? cur.coverage : ''} onChange={(coverage) => set({ coverage })} options={COVERAGES.map((c) => ({ id: c.id, label: c.name }))} /></Row>
        <Row title="Pressure"><Segmented label="Pressure" value={call ? cur.pressure : ''} onChange={(pressure) => set({ pressure })} options={PRESSURES.map((p) => ({ id: p.id, label: p.id === 'none' ? 'None' : p.name }))} /></Row>
      </div>
      {call && forcedName && <p className="mt-2 text-sm text-muted">This pressure plays {forcedName} behind it.</p>}
    </Panel>
  )
}

function Row({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</div>
      {children}
    </div>
  )
}

export const sameCall = (a: DefenseCall, b: DefenseCall) => a.front === b.front && a.coverage === b.coverage && a.pressure === b.pressure
