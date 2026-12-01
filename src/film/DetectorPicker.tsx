import { Check, CloudDownload, Cpu, Trash2, TriangleAlert } from 'lucide-react'
import { useEffect } from 'react'
import { Segmented } from '../ui/kit'
import { megabytes, recommendTier, TIER_ORDER, TIERS, type DeviceCaps, type TierChoice } from './ai/models'
import { effectiveTier, useDetectorChoice } from './detectorChoice'

const OPTIONS: { id: TierChoice; label: string }[] = [{ id: 'auto', label: 'Auto' }, ...TIER_ORDER.map((t) => ({ id: t as TierChoice, label: TIERS[t].label }))]

function autoReason(c: DeviceCaps): string {
  if (c.mobile) return 'on a tablet'
  if (!c.webgpu) return 'because this browser has no WebGPU graphics'
  if (recommendTier(c) === 'fast') return 'because this computer is light on memory or cores'
  return 'because this computer has WebGPU graphics'
}

/** Coach override for the player detector: Auto / Fast / Balanced / Accurate, with size and offline status. */
export default function DetectorPicker() {
  const { choice, caps, cached, setChoice, refresh, remove } = useDetectorChoice()
  useEffect(() => {
    void refresh()
  }, [refresh])
  const tierId = effectiveTier(choice, caps)
  const tier = TIERS[tierId]
  const isCached = !!cached[tierId]
  const slowHere = caps && choice !== 'auto' && tierId !== 'fast' && (!caps.webgpu || caps.mobile)

  return (
    <div className="flex flex-col gap-3" data-testid="detector-picker">
      <Segmented label="Player detector" value={choice} options={OPTIONS} onChange={setChoice} />
      <div className="flex flex-col gap-1 text-sm">
        <p className="flex flex-wrap items-center gap-x-2">
          <Cpu className="size-4 shrink-0 text-muted" aria-hidden />
          <span data-testid="detector-tier">
            {choice === 'auto' ? <>Auto picks <b className="font-semibold">{tier.label}</b>{caps ? ` ${autoReason(caps)}` : ''}. </> : null}
            {tier.model}, {megabytes(tier.bytes)} MB.
          </span>
        </p>
        <p className="text-muted">{tier.blurb}</p>
        <p className="flex min-h-11 flex-wrap items-center gap-x-3" data-testid="detector-cache">
          {isCached ? (
            <>
              <span className="inline-flex items-center gap-1.5 font-semibold text-primary-text"><Check className="size-4" aria-hidden />Downloaded, works offline</span>
              <button type="button" onClick={() => void remove(tierId)} className="inline-flex min-h-11 items-center gap-1.5 px-2 font-semibold text-muted hover:text-ink">
                <Trash2 className="size-4" aria-hidden />Remove download
              </button>
            </>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-muted"><CloudDownload className="size-4" aria-hidden />Downloads once ({megabytes(tier.bytes)} MB) on the next breakdown, then works offline</span>
          )}
        </p>
        {slowHere && (
          <p className="inline-flex items-center gap-1.5 font-semibold text-secondary-text" role="note">
            <TriangleAlert className="size-4 shrink-0" aria-hidden />{caps?.mobile ? 'On a tablet this model runs hot and slow; Fast is recommended.' : 'Without WebGPU this model is several times slower than Fast.'}
          </p>
        )}
      </div>
    </div>
  )
}
