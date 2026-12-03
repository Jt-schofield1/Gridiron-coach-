import type { ReactNode } from 'react'
import { modelUrl, TIER_ORDER, TIERS } from '../film/ai/models'

const pct = (v: number) => `${Math.round(v * 100)}%`

function Ext({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" className="font-semibold text-primary-text underline decoration-2 underline-offset-2">
      {children}
    </a>
  )
}

/**
 * Credits and licences for what ships inside the app: the film room's player-detector models and,
 * for the fine-tuned one, the training data whose licence asks for attribution (CC BY 4.0).
 * Everything here is read from the model catalogue (src/film/ai/models.ts).
 */
export default function Credits() {
  const tuned = TIER_ORDER.map((t) => TIERS[t]).filter((t) => t.training)
  const stock = TIER_ORDER.map((t) => TIERS[t]).filter((t) => !t.training)
  return (
    <div className="grid gap-6 text-sm leading-relaxed" data-testid="credits">
      {tuned.map((t) => {
        const tr = t.training!
        return (
          <div key={t.id} className="grid gap-3">
            <h3 className="text-base font-semibold">Player detector: {t.label} ({t.model})</h3>
            <p>
              Fine-tuned from {tr.base} by <Ext href="https://github.com/roboflow/rf-detr">Roboflow&rsquo;s RF-DETR</Ext>, under the{' '}
              <Ext href={t.licence.url}>{t.licence.name}</Ext> licence. {tr.packaging}.
            </p>
            <p className="text-muted">
              On 18 held-out game-film frames (501 people) it finds {pct(tr.heldout.recall)} of the people at {pct(tr.heldout.precision)} precision
              (AP50 {tr.heldout.ap50.toFixed(3)}), against {pct(tr.heldout.baseline.recall)} / {pct(tr.heldout.baseline.precision)} (AP50{' '}
              {tr.heldout.baseline.ap50.toFixed(3)}) for the stock model. Source: {tr.run}.
            </p>
            <div>
              <p className="font-semibold">Trained on</p>
              <ul className="mt-1 grid list-disc gap-2 pl-5">
                {tr.data.map((d) => (
                  <li key={d.url} data-testid="credit-dataset">
                    <Ext href={d.url}>{d.name}</Ext> by {d.by}, licensed under <Ext href={d.licenceUrl}>{d.licence}</Ext>.
                    {d.changes ? <> Changes: {d.changes}.</> : null}
                  </li>
                ))}
              </ul>
            </div>
            <p className="text-muted">
              Model file: <Ext href={modelUrl(t)}>{modelUrl(t).split('/').pop()}</Ext>, with its{' '}
              <Ext href={modelUrl(t).replace(/-[a-z0-9]+\.onnx$/, '-ATTRIBUTION.md')}>attribution</Ext> and{' '}
              <Ext href={modelUrl(t).replace(/\.onnx$/, '.json')}>model card</Ext>.
            </p>
          </div>
        )
      })}
      <div className="grid gap-2">
        <h3 className="text-base font-semibold">Other detector models</h3>
        <ul className="grid list-disc gap-1 pl-5">
          {stock.map((t) => (
            <li key={t.id}>
              {t.label}: {t.model} (COCO weights), <Ext href={t.licence.url}>{t.licence.name}</Ext>, exported by onnx-community.
            </li>
          ))}
        </ul>
        <p className="text-muted">Models run on this device with ONNX Runtime Web (MIT).</p>
      </div>
    </div>
  )
}
