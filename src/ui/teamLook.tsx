/**
 * Team look: color picker and live jersey preview, shared by onboarding and settings.
 * Imports the color engine (culori), so only lazy-loaded routes should import this file.
 */
import { motion } from 'motion/react'
import { useMemo } from 'react'
import { Check, Plus, Trash2 } from 'lucide-react'
import { buildTeamTheme, type Mode } from '../theme/teamTheme'
import { PRESETS } from '../onboarding/colorPresets'
import { Group, Segmented, spring } from './kit'

const SLOT = ['Primary', 'Secondary', 'Trim'] as const

export function ColorPicker({ colors, mode, onChange }: {
  colors: string[]; mode: Mode; onChange: (patch: { colors?: string[]; mode?: Mode }) => void
}) {
  const theme = useMemo(() => buildTeamTheme(colors, mode), [colors, mode])
  const allPass = theme.checks.every((c) => c.ratio >= c.min)
  const setColor = (i: number, v: string) => { const c = [...colors]; c[i] = v; onChange({ colors: c }) }
  return (
    <div>
      <div className="flex flex-wrap items-end gap-5">
        {colors.map((c, i) => (
          <motion.div key={i} layout transition={spring} className="flex flex-col items-start gap-1.5">
            <label className="relative h-28 w-20 -skew-x-12 cursor-pointer border-2 border-ink/10 shadow-[6px_6px_0_var(--border)]" style={{ background: c }}>
              <input type="color" aria-label={`${SLOT[i]} color`} value={c} onChange={(e) => setColor(i, e.target.value)} className="absolute inset-0 size-full cursor-pointer opacity-0" />
            </label>
            <div className="flex items-center gap-1">
              <span className="text-sm font-semibold">{SLOT[i]}</span>
              {colors.length > 1 && (
                <button type="button" aria-label={`Remove ${SLOT[i].toLowerCase()} color`} className="grid size-11 place-items-center text-muted hover:text-ink" onClick={() => onChange({ colors: colors.filter((_, j) => j !== i) })}><Trash2 size={16} /></button>
              )}
            </div>
          </motion.div>
        ))}
        {colors.length < 3 && (
          <button type="button" className="mb-12 grid h-28 w-20 -skew-x-12 place-items-center border-2 border-dashed border-line text-muted hover:border-ink hover:text-ink" aria-label="Add a color" onClick={() => onChange({ colors: [...colors, '#888888'] })}><Plus className="skew-x-12" /></button>
        )}
      </div>
      <p className="mt-2 flex items-center gap-2 font-semibold text-primary-text" aria-live="polite">
        <Check size={18} />{allPass ? 'Every screen stays readable in these colors.' : 'Adjusting shades so every screen stays readable.'}
      </p>
      <div className="mt-9">
        <Group label="Or start from a classic combo">
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
            {PRESETS.map((p) => (
              <button type="button" key={p.name} onClick={() => onChange({ colors: p.colors })} className="group flex min-h-12 items-center gap-3 text-left font-medium">
                <span className="flex h-7 w-12 shrink-0 -skew-x-12 overflow-hidden border border-line">{p.colors.map((c) => <span key={c} className="flex-1" style={{ background: c }} />)}</span>
                <span className="group-hover:underline">{p.name}</span>
              </button>
            ))}
          </div>
        </Group>
      </div>
      <div className="mt-8">
        <Group label="Appearance">
          <Segmented label="Appearance" value={mode} onChange={(v) => onChange({ mode: v })} options={[{ id: 'light', label: 'Light' }, { id: 'dark', label: 'Dark, for night games' }]} />
        </Group>
      </div>
    </div>
  )
}

/** Jersey plus a broadcast name slab, painted in the colors being picked. */
export function TeamPreview({ school, mascot, coachName, levels, players, coaches }: {
  school: string; mascot: string; coachName: string; levels: number; players: number; coaches: number
}) {
  const last = coachName.trim().split(' ').slice(-1)[0] || 'Coach'
  return (
    <div>
      <JerseyArt num={players || 1} name={last} />
      <div className="mt-5 -skew-x-12 bg-primary px-5 py-3 text-on-primary">
        <div className="skew-x-12">
          <div className="font-display text-3xl leading-none">{school || 'Your school'}</div>
          <div className="text-sm">{mascot ? `${mascot} football` : 'Football'}{levels ? `, ${levels} level${levels > 1 ? 's' : ''}` : ''}</div>
        </div>
      </div>
      <div className="ml-4 inline-flex -skew-x-12 bg-secondary px-4 py-1.5 text-on-secondary">
        <span className="skew-x-12 font-semibold">{players} player{players === 1 ? '' : 's'}, {coaches} coach{coaches === 1 ? '' : 'es'}</span>
      </div>
    </div>
  )
}

/** Home jersey rendered in the chosen colors: body primary, numerals secondary with tertiary outline. */
export function JerseyArt({ num, name }: { num: number; name: string }) {
  return (
    <motion.svg viewBox="0 0 300 300" className="w-full drop-shadow-[0_18px_30px_rgb(0_0_0/.18)]" role="img" aria-label="Jersey preview" layout>
      <path d="M95 30 Q150 55 205 30 L265 60 L290 130 L245 145 L240 280 L60 280 L55 145 L10 130 L35 60 Z" fill="var(--raw-1)" stroke="var(--raw-3)" strokeWidth="3" />
      <path d="M95 30 Q150 70 205 30" fill="none" stroke="var(--raw-2)" strokeWidth="10" />
      <path d="M35 60 L10 130 L55 145 Z M265 60 L290 130 L245 145 Z" fill="var(--raw-2)" opacity=".9" />
      <path d="M22 100 L52 112 M278 100 L248 112" stroke="var(--raw-3)" strokeWidth="6" />
      <text x="150" y="112" textAnchor="middle" fontFamily="Archivo Variable" fontStretch="62%" fontWeight="800" fontSize="22" fill="var(--raw-2)" letterSpacing="2">{name.toUpperCase().slice(0, 14)}</text>
      <text x="150" y="238" textAnchor="middle" fontFamily="Graduate" fontSize="118" fill="var(--raw-2)" stroke="var(--raw-3)" strokeWidth="5" paintOrder="stroke">{num}</text>
    </motion.svg>
  )
}
