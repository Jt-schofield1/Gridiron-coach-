import { describe, expect, it } from 'vitest'
import { readFileSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { isMobileUA, modelUrl, recommendTier, resolveTier, STOCK, TIER_ORDER, TIERS, tierConfig } from './models'
import { DEFAULT_DETECTOR } from './detector'
import { decodeDetr } from './preprocess'

const laptopGpu = { webgpu: true, mobile: false, memoryGB: 8, cores: 8 }

describe('detector tiers', () => {
  it('Auto: a laptop with WebGPU gets Balanced', () => {
    expect(recommendTier(laptopGpu)).toBe('balanced')
    expect(recommendTier({ ...laptopGpu, memoryGB: undefined })).toBe('balanced') // Safari/Firefox do not report memory
  })

  it('Auto: iPad, WASM fallback and small machines get Fast', () => {
    expect(recommendTier({ ...laptopGpu, mobile: true })).toBe('fast') // iPad with Safari 26 WebGPU
    expect(recommendTier({ ...laptopGpu, webgpu: false })).toBe('fast')
    expect(recommendTier({ ...laptopGpu, memoryGB: 4 })).toBe('fast')
    expect(recommendTier({ ...laptopGpu, cores: 2 })).toBe('fast')
  })

  it('a coach override wins over Auto', () => {
    expect(resolveTier('accurate', { ...laptopGpu, mobile: true, webgpu: false })).toBe('accurate')
    expect(resolveTier('fast', laptopGpu)).toBe('fast')
    expect(resolveTier('auto', laptopGpu)).toBe('balanced')
  })

  it('iPadOS (desktop UA + touch) counts as mobile, a Mac does not', () => {
    const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15'
    expect(isMobileUA(mac, 5)).toBe(true)
    expect(isMobileUA(mac, 0)).toBe(false)
    expect(isMobileUA('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0', 0)).toBe(false)
    expect(isMobileUA('Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)', 5)).toBe(true)
  })

  it('every stock model is Apache-2.0 RF-DETR Nano/Small/Medium, pinned to a commit', () => {
    const stock = [...TIER_ORDER.map((id) => TIERS[id]).filter((t) => !t.path), STOCK.nanoStock]
    expect(stock.map((t) => t.model)).toEqual(['RF-DETR Small', 'RF-DETR Medium', 'RF-DETR Nano'])
    for (const t of stock) {
      expect(t.licence.name).toBe('Apache-2.0')
      expect(t.model).toMatch(/^RF-DETR (Nano|Small|Medium|Large)$/) // Atto/Femto/Pico/XL/2XL are PML 1.0: never
      expect(t.repo).toMatch(/^onnx-community\/rfdetr_(nano|small|medium|large)-ONNX$/)
      expect(t.revision).toMatch(/^[0-9a-f]{40}$/)
      expect(modelUrl(t)).toBe(`https://huggingface.co/${t.repo}/resolve/${t.revision}/onnx/model.onnx`)
      expect(tierConfig(t)).toMatchObject({ expectedBytes: t.bytes, inputSize: t.inputSize, classMap: 'auto' })
    }
    // Bigger tiers really are bigger inputs.
    expect(TIERS.fast.inputSize).toBeLessThan(TIERS.balanced.inputSize)
    expect(TIERS.balanced.inputSize).toBeLessThan(TIERS.accurate.inputSize)
  })

  it('Fast is the football fine-tune of Nano, served by the app itself with its size, hash and data credits', () => {
    const t = TIERS.fast
    expect(t.model).toMatch(/^RF-DETR Nano\b/) // an Apache-2.0 base; never Atto/Femto/Pico/XL/2XL
    expect(t.licence.name).toBe('Apache-2.0')
    expect(t.path).toMatch(/^\/models\/[a-z0-9.-]+\.onnx$/)
    expect(t.repo).toBeUndefined()
    expect(modelUrl(t)).toBe(t.path)
    expect(t.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(t.inputSize).toBe(384)
    expect(t.classMap).toEqual({ 0: 'player' })
    expect(tierConfig(t)).toEqual({ modelUrl: t.path, expectedBytes: t.bytes, expectedSha256: t.sha256, inputSize: 384, mean: t.mean, std: t.std, classMap: { 0: 'player' } })
    // iPad budget: a fraction of the stock download, and under GitHub's 50 MB warning
    expect(t.bytes).toBeLessThan(50e6)
    expect(t.bytes).toBeLessThan(STOCK.nanoStock.bytes / 2)
    // it was measured against the stock model and beats it on the held-out film
    expect(t.training!.heldout.ap50).toBeGreaterThan(t.training!.heldout.baseline.ap50)
    // the CC BY 4.0 training set is credited with a link to the set and to the licence
    const ccby = t.training!.data.filter((d) => d.licence === 'CC BY 4.0')
    expect(ccby).toHaveLength(1)
    expect(ccby[0].url).toBe('https://universe.roboflow.com/jonathan-kerbelis-h8vqg/high-school-football-yyjqo')
    expect(ccby[0].licenceUrl).toBe('https://creativecommons.org/licenses/by/4.0/')
    expect(ccby[0].changes).toBeTruthy()
  })

  it('the committed Fast model file matches the catalogue byte for byte', () => {
    const file = new URL(`../../../public${TIERS.fast.path}`, import.meta.url)
    expect(statSync(file).size).toBe(TIERS.fast.bytes)
    expect(createHash('sha256').update(readFileSync(file)).digest('hex')).toBe(TIERS.fast.sha256)
    const card = JSON.parse(readFileSync(new URL(`../../../public${TIERS.fast.path!.replace(/\.onnx$/, '.json')}`, import.meta.url), 'utf8'))
    expect(card).toMatchObject({ bytes: TIERS.fast.bytes, sha256: TIERS.fast.sha256, classmap: { 0: 'player' } })
  })

  it('the default detector is the Fast tier, decoding one class: logit 0 = player, the no-object slot ignored', () => {
    expect(DEFAULT_DETECTOR).toMatchObject({ modelUrl: TIERS.fast.path, expectedSha256: TIERS.fast.sha256, inputSize: 384, classMap: { 0: 'player' }, threshold: 0.35 })
    // labels [1, Q=2, C=2] as the export writes them; boxes cx,cy,w,h in 0..1
    const boxes = new Float32Array([0.5, 0.5, 0.1, 0.2, 0.2, 0.2, 0.1, 0.1])
    const logits = new Float32Array([3, -9, -9, 4]) // query 0: player; query 1: only the no-object logit is high
    const out = decodeDetr(boxes, logits, 2, 2, { 0: 'player' }, 1000, 500, 0.35)
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ cls: 'player', rawCls: 0 })
    for (const [k, v] of Object.entries({ x: 450, y: 200, w: 100, h: 100 })) expect(out[0][k as 'x']).toBeCloseTo(v, 3)
  })
})
