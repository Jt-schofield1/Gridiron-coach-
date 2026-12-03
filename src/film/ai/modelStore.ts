/**
 * Offline store for detector models: Cache Storage, readable from the page and
 * from the analysis worker. Each model is downloaded once (with progress),
 * checked against its catalogue size and kept until the coach removes it, so a
 * breakdown works with no network after the first one.
 *
 * Models are not handled by the service worker (it would keep a second copy of
 * a 100+ MB file); see vite.config.ts.
 */
export const MODEL_CACHE = 'gc-models-v1'
/** the service worker's old runtime cache for models; emptied once we manage models here */
const LEGACY_CACHE = 'ai-models'

export type DownloadProgress = (loaded: number, total: number) => void

const hasCaches = () => typeof caches !== 'undefined'

export async function isModelCached(url: string): Promise<boolean> {
  if (!hasCaches()) return false
  try {
    const c = await caches.open(MODEL_CACHE)
    return !!(await c.match(url))
  } catch {
    return false
  }
}

/** Ask the browser not to evict our storage (Safari otherwise may after weeks unused). Best effort. */
async function persist() {
  try {
    const s = (globalThis.navigator as Navigator | undefined)?.storage
    if (s?.persist && !(await s.persisted?.())) await s.persist()
  } catch {
    /* not supported */
  }
}

/**
 * The model's bytes: from the cache, else downloaded (streamed, reporting
 * progress) and then cached. `expectedBytes` (and `expectedSha256`, for files
 * we publish ourselves) guard against truncated or substituted files; a
 * mismatch is an error and nothing is cached.
 */
export async function loadModel(url: string, expectedBytes?: number, onProgress?: DownloadProgress, fetcher: typeof fetch = fetch, expectedSha256?: string): Promise<Uint8Array> {
  const cache = hasCaches() ? await caches.open(MODEL_CACHE).catch(() => null) : null
  const hit = await cache?.match(url)
  if (hit) {
    const bytes = new Uint8Array(await hit.arrayBuffer())
    if (!expectedBytes || bytes.length === expectedBytes) {
      onProgress?.(bytes.length, bytes.length)
      return bytes
    }
    await cache?.delete(url)
  }

  const res = await fetcher(url)
  if (!res.ok) throw new Error(`model download failed: HTTP ${res.status} ${url}`)
  const total = expectedBytes ?? Number(res.headers.get('content-length') ?? 0)
  let bytes: Uint8Array
  if (res.body) {
    const out = new Uint8Array(total || 0)
    let parts: Uint8Array[] | null = total ? null : []
    let loaded = 0
    const reader = res.body.getReader()
    let lastReport = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (parts) parts.push(value)
      else if (loaded + value.length > out.length) {
        // Bigger than the catalogue says: keep reading so the error below reports the real size.
        parts = [out.subarray(0, loaded), value]
      } else out.set(value, loaded)
      loaded += value.length
      if (loaded - lastReport > 512 * 1024 || loaded === total) {
        lastReport = loaded
        onProgress?.(loaded, total || loaded)
      }
    }
    bytes = parts ? concat(parts, loaded) : out.subarray(0, loaded)
  } else {
    bytes = new Uint8Array(await res.arrayBuffer())
  }
  onProgress?.(bytes.length, total || bytes.length)
  if (expectedBytes && bytes.length !== expectedBytes) throw new Error(`model download incomplete: got ${bytes.length} of ${expectedBytes} bytes from ${url}`)
  // crypto.subtle needs a secure context (https or localhost); a plain-http LAN dev server keeps the size check only
  if (expectedSha256 && globalThis.crypto?.subtle) {
    const got = await sha256Hex(bytes)
    if (got !== expectedSha256.toLowerCase()) throw new Error(`model download corrupt: sha256 ${got} is not the catalogue's ${expectedSha256} for ${url}`)
  }

  if (cache) {
    try {
      await cache.put(url, new Response(bytes as BodyInit, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(bytes.length) } }))
      await persist()
      if (hasCaches()) await caches.delete(LEGACY_CACHE)
    } catch {
      /* quota: still usable this session, just not offline */
    }
  }
  return bytes
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource))
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('')
}

function concat(parts: Uint8Array[], n: number) {
  const out = new Uint8Array(n)
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

export async function removeModel(url: string): Promise<void> {
  if (!hasCaches()) return
  const c = await caches.open(MODEL_CACHE)
  await c.delete(url)
}
