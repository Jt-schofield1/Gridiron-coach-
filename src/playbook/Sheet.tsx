import { motion } from 'motion/react'
import { X } from 'lucide-react'
import { useEffect, type ReactNode } from 'react'
import { spring } from '../ui/kit'

/** Bottom sheet on phones / portrait iPad, centered dialog from `sm` up. Escape or the scrim closes it. */
export function Sheet({ title, onClose, children, wide, footer }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; footer?: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <motion.div className="fixed inset-0 z-40 flex items-end justify-center sm:items-center sm:p-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <button type="button" aria-label="Close" className="absolute inset-0 cursor-default bg-ink/45" onClick={onClose} />
      <motion.div role="dialog" aria-modal="true" aria-label={title} initial={{ y: 48 }} animate={{ y: 0 }} exit={{ y: 48 }} transition={spring}
        className={`cut relative flex max-h-[92vh] w-full flex-col overflow-hidden border-t-4 border-primary bg-surface shadow-2xl ${wide ? 'sm:max-w-4xl' : 'sm:max-w-xl'}`}>
        <div className="flex items-center justify-between gap-4 px-6 pb-2 pt-5">
          <h2 className="font-display text-4xl">{title}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="mr-4 grid size-11 shrink-0 place-items-center hover:bg-surface-2"><X className="size-5" /></button>
        </div>
        <div className="overflow-y-auto px-6 pb-6 pt-2">{children}</div>
        {footer && <div className="flex justify-end border-t border-line px-6 py-4">{footer}</div>}
      </motion.div>
    </motion.div>
  )
}
