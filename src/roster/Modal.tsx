import { motion, useReducedMotion } from 'motion/react'
import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { spring } from '../ui/kit'

/**
 * A real modal sheet on the native <dialog>: showModal() makes the rest of the page inert,
 * traps focus, and Esc closes it. Focus goes back to whatever opened it.
 * Rises from the bottom edge on narrow screens, centred on wider ones.
 * Mount it inside <AnimatePresence> for the exit animation.
 */
export function Modal({ title, heading, onClose, children, footer, wide, testId }: {
  title: string; heading?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; testId?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const reduce = useReducedMotion()
  useEffect(() => {
    const d = ref.current
    const opener = document.activeElement as HTMLElement | null
    if (d && !d.open) d.showModal()
    return () => {
      if (d?.open) d.close()
      if (opener?.isConnected) opener.focus()
    }
  }, [])
  return (
    <motion.dialog ref={ref} aria-label={title} data-testid={testId}
      onCancel={(e) => { e.preventDefault(); onClose() }}
      // A click on the dialog element itself (not its content) is a click on the backdrop.
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
      initial={reduce ? { opacity: 0 } : { y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={reduce ? { opacity: 0 } : { y: 40, opacity: 0 }} transition={spring}
      className={`cut mx-auto mb-0 mt-auto max-h-[92dvh] w-full max-w-full flex-col overflow-hidden open:flex border-0 border-t-4 border-primary bg-surface p-0 text-ink shadow-2xl backdrop:bg-ink/45 sm:mb-auto ${wide ? 'sm:max-w-3xl' : 'sm:max-w-lg'}`}>
      <div className="flex items-center gap-3 px-6 pb-2 pt-5 sm:px-7">
        {heading ?? <h2 className="min-w-0 flex-1 truncate font-display text-4xl">{title}</h2>}
        <button type="button" aria-label="Close" onClick={onClose} className="grid size-11 shrink-0 place-items-center hover:bg-surface-2"><X /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6 pt-2 sm:px-7">{children}</div>
      {footer && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-6 py-4 sm:px-7">{footer}</div>}
    </motion.dialog>
  )
}
