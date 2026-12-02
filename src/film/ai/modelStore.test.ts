import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pickAvailableTier } from '../detectorChoice'
import { modelUrl, TIERS } from './models'
import { isModelCached, loadModel, MODEL_CACHE, removeModel } from './modelStore'

/** Minimal in-memory Cache Storage. */
function fakeCaches() {
  const stores = new Map<string, Map<string, Response>>()
  const open = async (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map())
    const m = stores.get(name)!
    return {
      match: async (url: string) => m.get(url)?.clone(),
      put: async (url: string, r: Response) => void m.set(url, r),
      delete: async (url: string) => m.delete(url),
    }
  }
  return { stores, api: { open, delete: async (n: string) => stores.delete(n) } }
}

function streamed(bytes: Uint8Array, chunk = 300_000) {
  return new Response(new ReadableStream({
    start(c) {
      for (let o = 0; o < bytes.length; o += chunk) c.enqueue(bytes.subarray(o, o + chunk))
      c.close()
    },
  }), { headers: { 'content-length': String(bytes.length) } })
}

const URL_A = 'https://huggingface.co/x/resolve/abc/onnx/model.onnx'
let fc: ReturnType<typeof fakeCaches>

beforeEach(() => {
  fc = fakeCaches()
  vi.stubGlobal('caches', fc.api)
})
afterEach(() => vi.unstubAllGlobals())

describe('model store', () => {
  it('downloads with progress, caches, then serves offline from the cache', async () => {
    const bytes = new Uint8Array(2_000_000).map((_, i) => i % 251)
    const fetcher = vi.fn(async () => streamed(bytes))
    const seen: [number, number][] = []
    const got = await loadModel(URL_A, bytes.length, (l, t) => seen.push([l, t]), fetcher as unknown as typeof fetch)
    expect(got).toEqual(bytes)
    expect(seen.length).toBeGreaterThan(2)
    expect(seen.at(-1)).toEqual([bytes.length, bytes.length])
    expect(seen.every(([l, t], i) => t === bytes.length && (i === 0 || l >= seen[i - 1][0]))).toBe(true)
    expect(await isModelCached(URL_A)).toBe(true)

    const offline = vi.fn(async () => { throw new TypeError('Failed to fetch') })
    const again = await loadModel(URL_A, bytes.length, undefined, offline as unknown as typeof fetch)
    expect(again).toEqual(bytes)
    expect(offline).not.toHaveBeenCalled()

    await removeModel(URL_A)
    expect(await isModelCached(URL_A)).toBe(false)
  })

  it('rejects a truncated download and caches nothing', async () => {
    const bytes = new Uint8Array(1000)
    await expect(loadModel(URL_A, 5000, undefined, (async () => streamed(bytes)) as unknown as typeof fetch)).rejects.toThrow(/incomplete/)
    expect(await isModelCached(URL_A)).toBe(false)
  })

  it('rejects an oversized download', async () => {
    const bytes = new Uint8Array(9000)
    await expect(loadModel(URL_A, 5000, undefined, (async () => streamed(bytes, 2000)) as unknown as typeof fetch)).rejects.toThrow(/got 9000 of 5000/)
  })

  it('reports HTTP errors', async () => {
    await expect(loadModel(URL_A, 10, undefined, (async () => new Response('no', { status: 404 })) as unknown as typeof fetch)).rejects.toThrow(/HTTP 404/)
  })

  it('drops the service worker’s old model cache once a model is stored here', async () => {
    await fc.api.open('ai-models')
    await loadModel(URL_A, 3, undefined, (async () => streamed(new Uint8Array(3))) as unknown as typeof fetch)
    expect([...fc.stores.keys()]).toEqual([MODEL_CACHE])
  })
})

describe('pickAvailableTier', () => {
  const store = async (t: keyof typeof TIERS) => (await fc.api.open(MODEL_CACHE)).put(modelUrl(TIERS[t]), new Response('x'))
  const online = async () => true
  const offline = async () => false

  it('uses the chosen tier when it is stored or the host answers', async () => {
    expect(await pickAvailableTier('balanced', online)).toEqual({ tier: 'balanced', substituted: false })
    await store('balanced')
    expect(await pickAvailableTier('balanced', offline)).toEqual({ tier: 'balanced', substituted: false })
  })

  it('offline: falls back to a stored tier (nearest, smaller first), else the basic detector', async () => {
    expect(await pickAvailableTier('accurate', offline)).toEqual({ tier: null, substituted: false })
    await store('fast')
    expect(await pickAvailableTier('accurate', offline)).toEqual({ tier: 'fast', substituted: true })
    await store('accurate')
    expect(await pickAvailableTier('balanced', offline)).toEqual({ tier: 'fast', substituted: true })
  })
})
