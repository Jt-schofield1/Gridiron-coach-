/**
 * "Recommended plays": the starter set for this program's scheme and levels (src/playbook/starter.ts),
 * with what's already in the book marked, so a coach whose program started before the library
 * existed (or who skipped some) can add the rest in one tap. Nothing already in the book is touched.
 */
import { motion } from 'motion/react'
import { Check, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { LEVELS, nameList } from '../data/labels'
import { LEVEL_ORDER, type Team } from '../data/types'
import { Slab, spring } from '../ui/kit'
import { SCHEMES } from './formations'
import { libraryPlay } from './library/browse'
import type { Play, Side } from './model'
import { PlayDiagram } from './PlayDiagram'
import { Sheet } from './Sheet'
import { LEVEL_TIER, TIER_BLURB, alreadyHas, recommendedFor, type Recommended, type Tier } from './starter'

const TIER_LABEL: Record<Tier, string> = { basic: 'Basic', jv: 'JV', varsity: 'Varsity' }

export function RecommendedSheet({ team, plays, sides, onClose, onAdd }: {
  team: Pick<Team, 'levels' | 'offense' | 'defense'>
  plays: Play[]
  /** sides this coach may add to */
  sides: Side[]
  onClose: () => void
  onAdd: (picks: Recommended[]) => void
}) {
  const all = useMemo(() => recommendedFor(team).filter((r) => sides.includes(r.side)), [team, sides])
  const have = useMemo(() => new Set(all.filter((r) => alreadyHas(plays, r)).map((r) => r.libraryId)), [all, plays])
  const [picked, setPicked] = useState(() => new Set(all.filter((r) => !have.has(r.libraryId)).map((r) => r.libraryId)))
  const chosen = all.filter((r) => picked.has(r.libraryId) && !have.has(r.libraryId))
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })

  const levels = LEVEL_ORDER.filter((l) => team.levels.includes(l))
  const tiers = [...new Set(all.map((r) => r.tier))]
  // "middle school and varsity": lower-case mid-sentence, except JV
  const levelNames = nameList(levels.map((l) => { const n = LEVELS.find((x) => x.id === l)!.label; return n === 'JV' ? n : n.toLowerCase() }))
  const top = levels.length ? LEVEL_TIER[levels[levels.length - 1]] : 'varsity'
  const off = SCHEMES.offense.find((s) => s.id === team.offense)?.name
  const def = SCHEMES.defense.find((s) => s.id === team.defense)?.name
  const missing = all.length - have.size

  return (
    <Sheet title="Recommended plays" onClose={onClose} wide footer={
      <div className="flex w-full flex-wrap items-center justify-end gap-x-5 gap-y-2">
        <span className="mr-auto text-sm text-muted" aria-live="polite">{missing === 0 ? 'All of these are in your playbook.' : `${chosen.length} of ${missing} selected`}</span>
        <Slab onClick={() => onAdd(chosen)} disabled={!chosen.length} data-testid="add-recommended">
          <Plus className="size-5" />{chosen.length ? `Add ${chosen.length} play${chosen.length === 1 ? '' : 's'}` : 'Add plays'}
        </Slab>
      </div>
    }>
      <p className="max-w-prose text-muted">
        Picked for {levelNames}{off && def ? `, with the ${off} offense and the ${def} defense` : ''}. {TIER_BLURB[top]}
        {' '}Plays already in your playbook stay as you left them.
      </p>
      {(['O', 'D'] as const).filter((s) => all.some((r) => r.side === s)).map((s) => {
        const rows = all.filter((r) => r.side === s)
        return (
          <section key={s} className="mt-6" aria-labelledby={`rec-${s}`}>
            <div className="flex items-end justify-between border-b-2 border-ink pb-1">
              <h3 id={`rec-${s}`} className="font-display text-3xl">{s === 'O' ? 'Offense' : 'Defense'}</h3>
              <span className="text-sm text-muted">{rows.length} plays</span>
            </div>
            <ul>
              {rows.map((r) => <Row key={r.libraryId} r={r} inBook={have.has(r.libraryId)} on={picked.has(r.libraryId)} showTier={tiers.length > 1} onToggle={() => toggle(r.libraryId)} />)}
            </ul>
          </section>
        )
      })}
    </Sheet>
  )
}

function Row({ r, inBook, on, showTier, onToggle }: { r: Recommended; inBook: boolean; on: boolean; showTier: boolean; onToggle: () => void }) {
  const play = useMemo(() => libraryPlay(r.libraryId), [r.libraryId])
  const checked = inBook || on
  return (
    <li className="border-b border-line">
      <motion.button type="button" role="checkbox" aria-checked={checked} aria-disabled={inBook} disabled={inBook} onClick={onToggle}
        whileTap={inBook ? undefined : { scale: 0.99 }} transition={spring} data-testid="recommended-row"
        className="flex min-h-16 w-full items-center gap-4 py-2 text-left disabled:cursor-default">
        <span aria-hidden className={`grid size-7 shrink-0 place-items-center border-2 ${checked ? 'border-primary bg-primary text-on-primary' : 'border-ink'} ${inBook ? 'opacity-50' : ''}`}>
          {checked && <Check className="size-4" strokeWidth={3} />}
        </span>
        <span className="hidden aspect-[16/10] w-24 shrink-0 border border-line bg-surface-2 sm:block">
          {play && <PlayDiagram play={play} view="fit" aspect={1.6} weight={1.6} labels={false} className="size-full" aria-hidden="true" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-display text-2xl leading-tight">{r.name}</span>
          <span className="mt-0.5 block text-sm text-muted">
            {play?.type === 'run' ? 'Run' : play?.type === 'pass' ? 'Pass' : play?.type === 'screen' ? 'Screen' : play?.type === 'pressure' ? 'Pressure' : play?.side === 'D' ? 'Coverage' : ''}
            {showTier ? `, ${TIER_LABEL[r.tier]} install` : ''}
          </span>
        </span>
        {inBook && <span className="shrink-0 text-sm font-semibold text-primary-text">In your playbook</span>}
      </motion.button>
    </li>
  )
}
