import { motion, type HTMLMotionProps } from 'motion/react'
import type { ReactNode } from 'react'

export const spring = { type: 'spring', stiffness: 420, damping: 34, mass: 0.8 } as const

export function Button({ variant = 'primary', className = '', children, ...rest }: HTMLMotionProps<'button'> & { variant?: 'primary' | 'ghost' | 'soft' }) {
  const v = {
    primary: 'bg-primary text-on-primary shadow-sm hover:brightness-110',
    soft: 'bg-primary-soft text-on-primary-soft hover:brightness-[.97]',
    ghost: 'bg-transparent text-ink hover:bg-surface-2',
  }[variant]
  return (
    <motion.button whileTap={{ scale: 0.96 }} transition={spring}
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-5 font-semibold transition-[filter,background] disabled:opacity-40 ${v} ${className}`} {...rest}>
      {children as ReactNode}
    </motion.button>
  )
}

export function Card({ className = '', children, ...rest }: HTMLMotionProps<'div'>) {
  return <motion.div layout transition={spring} className={`rounded-2xl border border-line bg-surface p-5 shadow-[0_1px_2px_rgb(0_0_0/.04),0_8px_24px_-12px_rgb(0_0_0/.12)] ${className}`} {...rest}>{children as ReactNode}</motion.div>
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  )
}

/** For groups of buttons/chips: a fieldset, so the caption doesn't become one button's label. */
export function Group({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="block">
      <legend className="mb-1.5 block text-sm font-semibold">{label}</legend>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </fieldset>
  )
}

export const inputCls = 'w-full min-h-11 rounded-xl border border-line bg-surface px-3.5 text-base outline-none transition focus:border-primary-ui focus:ring-4 focus:ring-primary-soft'

export function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <motion.button type="button" whileTap={{ scale: 0.95 }} transition={spring} onClick={onClick} aria-pressed={on}
      className={`min-h-11 rounded-full border px-4 text-sm font-semibold transition-colors ${on ? 'border-transparent bg-primary text-on-primary' : 'border-line bg-surface hover:bg-surface-2'}`}>
      {children}
    </motion.button>
  )
}
