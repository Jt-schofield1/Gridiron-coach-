import { describe, expect, it } from 'vitest'
import { isMobileUA, modelUrl, recommendTier, resolveTier, TIER_ORDER, TIERS, tierConfig } from './models'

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

  it('every model is Apache-2.0 RF-DETR Nano/Small/Medium, pinned to a commit', () => {
    for (const id of TIER_ORDER) {
      const t = TIERS[id]
      expect(t.licence.name).toBe('Apache-2.0')
      expect(t.model).toMatch(/^RF-DETR (Nano|Small|Medium|Large)$/) // Atto/Femto/Pico/XL/2XL are PML 1.0: never
      expect(t.repo).toMatch(/^onnx-community\/rfdetr_(nano|small|medium|large)-ONNX$/)
      expect(t.revision).toMatch(/^[0-9a-f]{40}$/)
      expect(modelUrl(t)).toBe(`https://huggingface.co/${t.repo}/resolve/${t.revision}/onnx/model.onnx`)
      expect(tierConfig(t)).toMatchObject({ expectedBytes: t.bytes, inputSize: t.inputSize })
    }
    // Bigger tiers really are bigger inputs.
    expect(TIERS.fast.inputSize).toBeLessThan(TIERS.balanced.inputSize)
    expect(TIERS.balanced.inputSize).toBeLessThan(TIERS.accurate.inputSize)
  })
})
