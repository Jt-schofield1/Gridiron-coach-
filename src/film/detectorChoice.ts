/**
 * The coach's player-detector choice (Auto / Fast / Balanced / Accurate), what
 * this device supports, and which models are already stored for offline use.
 */
import { create } from 'zustand'
import { modelUrl, probeDevice, resolveTier, STOCK, TIER_ORDER, TIERS, type DeviceCaps, type ModelTier, type TierChoice, type TierId } from './ai/models'
import { isModelCached, removeModel } from './ai/modelStore'

const KEY = 'gc.film.detector'
const CHOICES: TierChoice[] = ['auto', ...TIER_ORDER]

function readChoice(): TierChoice {
  try {
    const v = localStorage.getItem(KEY) as TierChoice | null
    return v && CHOICES.includes(v) ? v : 'auto'
  } catch {
    return 'auto'
  }
}

export interface DetectorChoiceState {
  choice: TierChoice
  caps: DeviceCaps | null
  cached: Partial<Record<TierId, boolean>>
  setChoice: (c: TierChoice) => void
  /** probe the device and the model cache (cheap; call when the picker shows) */
  refresh: () => Promise<void>
  remove: (t: TierId) => Promise<void>
}

export const useDetectorChoice = create<DetectorChoiceState>((set, get) => ({
  choice: readChoice(),
  caps: null,
  cached: {},
  setChoice: (choice) => {
    try {
      localStorage.setItem(KEY, choice)
    } catch {
      /* private mode: choice lasts this session */
    }
    set({ choice })
  },
  refresh: async () => {
    const caps = await probeDevice()
    const flags = await Promise.all(TIER_ORDER.map((t) => isModelCached(modelUrl(TIERS[t]))))
    set({ caps, cached: Object.fromEntries(TIER_ORDER.map((t, i) => [t, flags[i]])) })
  },
  remove: async (t) => {
    // Removing Fast also frees the stock Nano a device may still hold from before the football model shipped.
    for (const m of storedFor(t)) await removeModel(modelUrl(m))
    await get().refresh()
  },
}))

/** The tier a choice resolves to on this device (Fast until the probe finishes). */
export function effectiveTier(choice: TierChoice, caps: DeviceCaps | null): TierId {
  return caps ? resolveTier(choice, caps) : choice === 'auto' ? 'fast' : choice
}

/** The files that can stand in for a tier: its own, then (Fast only) the stock Nano stored before the football model shipped. */
function storedFor(t: TierId): ModelTier[] {
  return t === 'fast' ? [TIERS.fast, STOCK.nanoStock] : [TIERS[t]]
}

export interface TierPick {
  tier: TierId | null
  /** the file to load (a tier's own, or the stock Nano standing in for Fast) */
  model: ModelTier | null
  substituted: boolean
}

/**
 * Which model a breakdown should load. The chosen tier if it is stored or the
 * host answers; otherwise (offline) any stored model, the chosen tier's older
 * stock file first, then other tiers nearest first; otherwise none, and the
 * built-in basic detector runs.
 */
export async function pickAvailableTier(want: TierId, reachable: (url: string) => Promise<boolean>): Promise<TierPick> {
  const own = TIERS[want]
  if (await isModelCached(modelUrl(own))) return { tier: want, model: own, substituted: false }
  if (await reachable(modelUrl(own))) return { tier: want, model: own, substituted: false }
  const wi = TIER_ORDER.indexOf(want)
  const others = TIER_ORDER.filter((t) => t !== want).sort((a, b) => Math.abs(TIER_ORDER.indexOf(a) - wi) - Math.abs(TIER_ORDER.indexOf(b) - wi))
  for (const t of [want, ...others]) {
    for (const m of storedFor(t)) {
      if (m === own) continue
      if (await isModelCached(modelUrl(m))) return { tier: t, model: m, substituted: true }
    }
  }
  return { tier: null, model: null, substituted: false }
}
