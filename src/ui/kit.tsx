import { AnimatePresence, motion, useReducedMotion, type HTMLMotionProps } from 'motion/react'
import { useEffect, useId, type ReactNode } from 'react'
import { Link, type LinkProps } from 'react-router'

export const spring = { type: 'spring', stiffness: 420, damping: 34, mass: 0.8 } as const

/** Every top-level screen shares one column and one title size, so moving between them doesn't jump. */
export const pageCls = 'mx-auto max-w-6xl px-5 pt-6 pb-12 md:px-10 md:pt-10'
export const titleCls = 'font-display text-6xl md:text-7xl'

/** Primary action: a broadcast-style parallelogram. Text stays upright. */
export function Slab({ className = '', children, ...rest }: HTMLMotionProps<'button'>) {
  return (
    <motion.button whileTap={{ scale: 0.96 }} transition={spring}
      className={`group relative inline-flex min-h-12 items-center justify-center px-7 font-display text-xl text-on-primary disabled:opacity-40 ${className}`} {...rest}>
      <span aria-hidden className="absolute inset-0 -skew-x-12 bg-primary transition-[filter] group-hover:brightness-110" />
      <span aria-hidden className="absolute inset-y-0 -right-2 w-1.5 -skew-x-12 bg-secondary" />
      <span className="relative flex items-center gap-2">{children as ReactNode}</span>
    </motion.button>
  )
}

const MotionLink = motion.create(Link)

/** Slab that navigates: same look as Slab, but a real link (one tab stop, opens in a new tab). */
export function SlabLink({ className = '', children, to, ...rest }: Pick<LinkProps, 'to' | 'replace' | 'state' | 'children'> & { className?: string; 'data-testid'?: string }) {
  return (
    <MotionLink whileTap={{ scale: 0.96 }} transition={spring}
      to={to} className={`group relative inline-flex min-h-12 items-center justify-center px-7 font-display text-xl text-on-primary ${className}`} {...rest}>
      <span aria-hidden className="absolute inset-0 -skew-x-12 bg-primary transition-[filter] group-hover:brightness-110" />
      <span aria-hidden className="absolute inset-y-0 -right-2 w-1.5 -skew-x-12 bg-secondary" />
      <span className="relative flex items-center gap-2">{children as ReactNode}</span>
    </MotionLink>
  )
}

/** Secondary / quiet actions. */
export function Button({ variant = 'ghost', className = '', children, ...rest }: HTMLMotionProps<'button'> & { variant?: 'ghost' | 'line' | 'soft' }) {
  const v = {
    ghost: 'text-ink hover:bg-surface-2',
    line: 'border-2 border-ink text-ink hover:bg-ink hover:text-bg',
    soft: 'bg-primary-soft text-on-primary-soft hover:brightness-[.97]',
  }[variant]
  return (
    <motion.button whileTap={{ scale: 0.96 }} transition={spring}
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-sm px-4 font-semibold transition-colors disabled:opacity-40 ${v} ${className}`} {...rest}>
      {children as ReactNode}
    </motion.button>
  )
}

/** Plain surface. `cut` = the screen's primary surface (numeral-patch notch). */
export function Panel({ cut = false, className = '', children, ...rest }: HTMLMotionProps<'div'> & { cut?: boolean }) {
  return (
    <motion.div className={`relative bg-surface ${cut ? 'cut border-t-4 border-primary' : 'rounded-sm border border-line'} ${className}`} {...rest}>
      {children as ReactNode}
    </motion.div>
  )
}
/** @deprecated use Panel */
export const Card = Panel

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block font-semibold">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-sm text-muted">{hint}</span>}
    </label>
  )
}

/** For groups of toggles: a fieldset, so the caption doesn't become one button's label. */
export function Group({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="block">
      <legend className="mb-2 block font-semibold">{label}</legend>
      {children}
      {hint && <span className="mt-1.5 block text-sm text-muted">{hint}</span>}
    </fieldset>
  )
}

/** Underlined "marker on whiteboard" input. */
export const inputCls = 'w-full min-h-12 rounded-none border-0 border-b-2 border-line bg-transparent px-0.5 text-lg outline-none transition-colors placeholder:text-muted/70 focus:border-primary-ui focus-visible:outline-none'

/** Multi-select toggle. Selected state fills with a slanted team-color slab. */
export function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <motion.button type="button" whileTap={{ scale: 0.95 }} transition={spring} onClick={onClick} aria-pressed={on}
      className={`relative min-h-11 px-4 font-semibold transition-colors ${on ? 'text-on-primary' : 'text-ink'}`}>
      <span aria-hidden className={`absolute inset-0 -skew-x-12 border-2 transition-colors ${on ? 'border-primary bg-primary' : 'border-line bg-surface hover:border-ink'}`} />
      <span className="relative">{children}</span>
    </motion.button>
  )
}

/**
 * The sliding active-state slab (nav, toggles). Layout animations write an inline `transform`,
 * which would wipe a `-skew-x-12` class after the first slide; the skew is a motion value instead,
 * so Motion composes it into every transform it writes.
 */
export function SlantPill({ layoutId, className = 'bg-primary' }: { layoutId: string; className?: string }) {
  return <motion.span layoutId={layoutId} transition={spring} aria-hidden style={{ skewX: -12 }} className={`absolute inset-0 ${className}`} />
}

/** Single-select segmented control with a slanted pill that slides between options. */
export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: ReactNode }[]; onChange: (v: T) => void; label: string }) {
  const id = useId()
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex flex-wrap gap-1 border-b-2 border-line pb-1">
      {options.map((o) => (
        <button key={o.id} role="radio" aria-checked={value === o.id} onClick={() => onChange(o.id)}
          className={`relative min-h-11 px-4 font-semibold transition-colors ${value === o.id ? 'text-on-primary' : 'text-muted hover:text-ink'}`}>
          {value === o.id && <SlantPill layoutId={`seg-${id}`} />}
          <span className="relative">{o.label}</span>
        </button>
      ))}
    </div>
  )
}

/** Jersey number tag in collegiate block numerals. */
export function Jersey({ n, size = 'md', tone = 'primary', layoutId }: { n?: number; size?: 'sm' | 'md' | 'lg'; tone?: 'primary' | 'quiet'; layoutId?: string }) {
  const s = { sm: 'h-8 w-9 text-base', md: 'h-12 w-13 text-2xl', lg: 'h-16 w-18 text-4xl' }[size]
  const t = tone === 'primary' ? 'bg-primary text-on-primary' : 'bg-surface-2 text-ink'
  return <motion.span layoutId={layoutId} className={`cut-sm grid shrink-0 place-items-center font-jersey ${s} ${t}`}>{n ?? '–'}</motion.span>
}

export const HashRule = ({ className = '' }: { className?: string }) => <div aria-hidden className={`hash-rule ${className}`} />

/**
 * Diagonal team-color wipe. Render with a changing `k` to play it.
 * Three slabs sweep across; content behind swaps at the midpoint.
 */
export function Wipe({ k, skipFirst = false }: { k: string | number; skipFirst?: boolean }) {
  const reduce = useReducedMotion()
  if (reduce) return null
  return (
    // skipFirst: stay quiet when the screen first mounts (arriving by the nav has its own transition).
    <AnimatePresence initial={!skipFirst}>
      <motion.div key={k} aria-hidden className="pointer-events-none fixed inset-0 z-50 overflow-hidden">
        {['bg-primary', 'bg-secondary', 'bg-tertiary'].map((c, i) => (
          <motion.span key={c} className={`absolute inset-y-[-20%] left-0 w-[160%] -skew-x-[20deg] ${c}`}
            initial={{ x: '-170%' }} animate={{ x: '110%' }}
            transition={{ duration: 0.75, ease: [0.7, 0, 0.2, 1], delay: i * 0.06 }} />
        ))}
      </motion.div>
    </AnimatePresence>
  )
}

/**
 * Progress through a real sequence, drawn as a drive down the field:
 * yard lines from your own 20 to the end zone; the ball marker advances each step.
 */
export function FieldProgress({ step, total, endzone }: { step: number; total: number; endzone: string }) {
  const pct = total <= 1 ? 1 : step / (total - 1)
  return (
    <div className="relative h-14 overflow-hidden bg-surface-2" role="progressbar" aria-valuemin={1} aria-valuemax={total} aria-valuenow={step + 1} aria-label={`Step ${step + 1} of ${total}`}>
      <div className="absolute inset-y-0 left-0 right-[14%]">
        {Array.from({ length: 9 }, (_, i) => (
          <span key={i} aria-hidden className="absolute inset-y-0 w-0.5 bg-line" style={{ left: `${(i / 8) * 100}%` }}>
            <span className="absolute top-1 left-1.5 font-jersey text-xs text-muted">{[20, 30, 40, 50, 40, 30, 20, 10, ''][i]}</span>
          </span>
        ))}
        <motion.div className="absolute inset-y-0 left-0 bg-primary/15" initial={false} animate={{ width: `${pct * 100}%` }} transition={spring} />
        <motion.div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2" initial={false} animate={{ left: `${pct * 100}%` }} transition={{ type: 'spring', stiffness: 160, damping: 18 }}>
          <svg width="34" height="22" viewBox="0 0 34 22" aria-hidden><ellipse cx="17" cy="11" rx="16" ry="10" fill="#8a4a1c" /><path d="M9 11h16M13 8v6M17 8v6M21 8v6" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" /></svg>
        </motion.div>
      </div>
      <div className="absolute inset-y-0 right-0 flex w-[14%] items-center justify-center overflow-hidden bg-primary px-1">
        <span className="truncate font-display text-lg text-on-primary">{endzone}</span>
      </div>
    </div>
  )
}

export type ToastMsg = { text: string; action?: { label: string; run: () => void } }

/**
 * Feedback after an action: an ink broadcast strip led by a team-color slab. It sits over the content
 * column, never over the nav, and carries at most one action (Undo, Open it). Mount one per page and
 * pass null to hide it; it clears itself after `ms` (longer when it offers an action).
 */
export function Toast({ msg, onDone, ms = 5000, testId }: { msg: ToastMsg | null; onDone: () => void; ms?: number; testId?: string }) {
  const reduce = useReducedMotion()
  const wait = msg?.action ? ms + 2000 : ms
  useEffect(() => {
    if (!msg) return
    const t = setTimeout(onDone, wait)
    return () => clearTimeout(t)
  }, [msg, onDone, wait])
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-24 z-50 flex justify-center px-4 md:bottom-6 md:left-[76px] lg:left-64">
      <AnimatePresence>
        {msg && (
          // one strip: a new message replaces the text in place rather than stacking a second toast
          <motion.div key="toast" role="status" data-testid={testId}
            initial={reduce ? { opacity: 0 } : { opacity: 0, x: -32 }} animate={{ opacity: 1, x: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: 12, transition: { duration: 0.16 } }} transition={spring}
            className="slab-shadow pointer-events-auto flex max-w-[min(44rem,100%)] items-center gap-3 bg-ink py-1 pr-1.5 font-semibold text-bg">
            <span aria-hidden className="-ml-1 w-3 self-stretch -skew-x-12 bg-primary" />
            <motion.span key={msg.text} className="py-2" initial={reduce ? false : { opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={spring}>{msg.text}</motion.span>
            {msg.action
              ? <button type="button" className="min-h-11 shrink-0 px-3 font-bold underline underline-offset-4" onClick={() => { msg.action!.run(); onDone() }}>{msg.action.label}</button>
              : <span className="w-2" />}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
