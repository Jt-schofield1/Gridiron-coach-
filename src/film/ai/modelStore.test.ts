import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pickAvailableTier } from '../detectorChoice'
import { modelUrl, STOCK, TIERS } from './models'
import { isModelCached, loadModel, MODEL_CACHE, removeModel, sha256Hex } from './modelStore'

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

  it('checks the sha256 when the catalogue has one: a substituted file of the right size is refused', async () => {
    const bytes = new Uint8Array(4000).map((_, i) => i % 7)
    const sha = await sha256Hex(bytes)
    expect(sha).toMatch(/^[0-9a-f]{64}$/)
    expect(await loadModel(URL_A, bytes.length, undefined, (async () => streamed(bytes)) as unknown as typeof fetch, sha)).toEqual(bytes)
    await removeModel(URL_A)
    const other = bytes.map((b) => b ^ 1)
    await expect(loadModel(URL_A, bytes.length, undefined, (async () => streamed(other)) as unknown as typeof fetch, sha)).rejects.toThrow(/sha256/)
    expect(await isModelCached(URL_A)).toBe(false)
  })

  it('sha256Hex is the standard digest', async () => {
    expect(await sha256Hex(new TextEncoder().encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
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
  const store = async (url: string) => (await fc.api.open(MODEL_CACHE)).put(url, new Response('x'))
  const tier = (t: keyof typeof TIERS) => modelUrl(TIERS[t])
  const online = async () => true
  const offline = async () => false

  it('uses the chosen tier when it is stored or the host answers', async () => {
    expect(await pickAvailableTier('balanced', online)).toEqual({ tier: 'balanced', model: TIERS.balanced, substituted: false })
    await store(tier('balanced'))
    expect(await pickAvailableTier('balanced', offline)).toEqual({ tier: 'balanced', model: TIERS.balanced, substituted: false })
  })

  it('offline: falls back to a stored tier (nearest, smaller first), else the basic detector', async () => {
    expect(await pickAvailableTier('accurate', offline)).toEqual({ tier: null, model: null, substituted: false })
    await store(tier('fast'))
    expect(await pickAvailableTier('accurate', offline)).toEqual({ tier: 'fast', model: TIERS.fast, substituted: true })
    await store(tier('accurate'))
    expect(await pickAvailableTier('balanced', offline)).toEqual({ tier: 'fast', model: TIERS.fast, substituted: true })
  })

  it('offline, football Fast not stored: the stock Nano stored before it shipped stands in', async () => {
    await store(modelUrl(STOCK.nanoStock))
    expect(await pickAvailableTier('fast', offline)).toEqual({ tier: 'fast', model: STOCK.nanoStock, substituted: true })
    expect(await pickAvailableTier('balanced', offline)).toEqual({ tier: 'fast', model: STOCK.nanoStock, substituted: true })
    // online, the football model is fetched instead
    expect(await pickAvailableTier('fast', online)).toEqual({ tier: 'fast', model: TIERS.fast, substituted: false })
    // and once it is stored, it wins over the stock file
    await store(tier('fast'))
    expect(await pickAvailableTier('balanced', offline)).toEqual({ tier: 'fast', model: TIERS.fast, substituted: true })
  })
})
