import { AnimatePresence, motion } from 'motion/react'
import { Check, Minus, Plus, Sparkles, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { spring } from '../ui/kit'

/** Bottom sheet on iPad, centred dialog on laptop. */
export function Sheet({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <motion.div className="fixed inset-0 z-40 flex items-end justify-center sm:items-center sm:p-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <button type="button" aria-label="Close" className="absolute inset-0 cursor-default bg-ink/45" onClick={onClose} />
      <motion.div role="dialog" aria-modal="true" aria-label={title} initial={{ y: 48 }} animate={{ y: 0 }} exit={{ y: 48 }} transition={spring}
        className="cut relative flex max-h-[92vh] w-full flex-col overflow-hidden border-t-4 border-primary bg-surface shadow-2xl sm:max-w-xl">
        <div className="flex items-center justify-between px-6 pb-2 pt-5">
          <h2 className="font-display text-4xl">{title}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="mr-4 grid size-11 place-items-center hover:bg-surface-2"><X className="size-5" /></button>
        </div>
        <div className="overflow-y-auto px-6 pb-6 pt-2">{children}</div>
        {footer && <div className="flex justify-end gap-3 border-t border-line px-6 py-4">{footer}</div>}
      </motion.div>
    </motion.div>
  )
}

export function Toast({ toast, onDone }: { toast: { text: ReactNode; action?: { label: string; run: () => void } } | null; onDone: () => void }) {
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(onDone, 6000)
    return () => clearTimeout(t)
  }, [toast, onDone])
  return (
    <AnimatePresence>
      {toast && (
        <motion.div role="status" initial={{ y: 24, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 24, opacity: 0 }} transition={spring}
          className="fixed inset-x-0 bottom-24 z-50 mx-auto flex w-fit max-w-[92vw] items-center gap-3 border-l-4 border-primary bg-ink py-1.5 pl-4 pr-1.5 font-semibold text-bg shadow-xl md:bottom-6">
          {toast.text}
          {toast.action ? <button type="button" className="min-h-10 px-3 font-bold underline" onClick={() => { toast.action?.run(); onDone() }}>{toast.action.label}</button> : <span className="w-2" />}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/** Number with big touch steppers. Empty = not entered. */
export function Stepper({ value, onChange, label, min = -99, max = 99, step = 1, placeholder = '–', format }: {
  value: number | undefined; onChange: (v: number | undefined) => void; label: string; min?: number; max?: number; step?: number; placeholder?: string; format?: (v: number) => string
}) {
  // Local mirror so quick repeated taps build on each other before the database round-trip lands.
  const [local, setLocal] = useState(value)
  useEffect(() => setLocal(value), [value])
  const set = (v: number) => {
    const n = Math.min(max, Math.max(min, v))
    setLocal(n)
    onChange(n)
  }
  return (
    <div className="inline-flex items-stretch border-b-2 border-line" role="group" aria-label={label}>
      <button type="button" aria-label={`Less ${label.toLowerCase()}`} onClick={() => set((local ?? 0) - step)} className="grid min-h-11 w-11 place-items-center text-ink hover:bg-surface-2"><Minus className="size-4" /></button>
      <input aria-label={label} inputMode="numeric" value={local === undefined ? '' : format ? format(local) : String(local)} placeholder={placeholder}
        onChange={(e) => {
          const t = e.target.value.replace(/[^\d-]/g, '')
          if (t === '' || t === '-') { setLocal(undefined); onChange(undefined) }
          else set(Number(t))
        }}
        className="w-14 bg-transparent text-center font-jersey text-2xl outline-none placeholder:text-muted/60" />
      <button type="button" aria-label={`More ${label.toLowerCase()}`} onClick={() => set((local ?? 0) + step)} className="grid min-h-11 w-11 place-items-center text-ink hover:bg-surface-2"><Plus className="size-4" /></button>
    </div>
  )
}

/**
 * An AI suggestion the coach can accept. Always labelled as a suggestion,
 * with its confidence; turns into a quiet check once the coach's tag matches.
 */
export function Suggest({ value, detail, confirmed, onAccept, testId }: { value: string; detail?: string; confirmed: boolean; onAccept: () => void; testId?: string }) {
  if (confirmed) {
    return <span className="inline-flex min-h-9 items-center gap-1.5 text-sm font-semibold text-muted" data-testid={testId}><Check className="size-4 text-primary-text" />Matches the AI read</span>
  }
  return (
    <span className="inline-flex min-h-11 w-fit max-w-full items-center gap-2 self-start border-l-4 border-secondary-text bg-surface-2 py-1 pr-1 pl-3 text-sm" data-testid={testId}>
      <Sparkles className="size-4 shrink-0 text-secondary-text" aria-hidden />
      <span>Suggested <b className="font-semibold">{value}</b>{detail && <span className="text-muted"> ({detail})</span>}</span>
      <button type="button" onClick={onAccept} className="min-h-9 bg-surface px-3 font-semibold text-primary-text hover:bg-primary-soft">Confirm</button>
    </span>
  )
}

/** A labelled row in a form list (label left on wide screens, stacked on narrow). */
export function TagRow({ label, children, aside }: { label: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="grid gap-x-5 gap-y-2 border-b border-line py-3.5 sm:grid-cols-[7.5rem_1fr]">
      <div className="pt-2.5 font-semibold">{label}</div>
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">{children}</div>
        {aside}
      </div>
    </div>
  )
}
