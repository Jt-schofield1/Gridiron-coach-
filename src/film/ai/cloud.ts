import type { PlaySegment, TrackHistory } from './types'

/**
 * OPTIONAL cloud path (stub). For long games or slow devices, a clip can be
 * sent to a serverless GPU endpoint (planned: Modal, pay-per-second, scale to
 * zero so idle cost is $0) running the same RF-DETR model at full frame rate.
 * Nothing here is implemented server-side yet; the local engine is the default
 * and must keep working offline.
 */
export interface CloudAnalyzeRequest {
  /** pre-signed URL of the clip (e.g. Cloudflare R2), so the video never transits our API */
  clipUrl: string
  fps: number
  /** model id/version on the server, e.g. 'rfdetr-nano-football-v1' */
  model: string
  segments?: Pick<PlaySegment, 'start' | 'end' | 'snapTime'>[]
}

export interface CloudAnalyzeResponse {
  jobId: string
  status: 'queued' | 'running' | 'done' | 'error'
  segments?: PlaySegment[]
  tracks?: TrackHistory[][]
  error?: string
}

export interface CloudAnalyzer {
  submit(req: CloudAnalyzeRequest): Promise<CloudAnalyzeResponse>
  poll(jobId: string): Promise<CloudAnalyzeResponse>
}

/** HTTP client for the future endpoint. `endpoint` comes from settings; auth via Supabase JWT. */
export function createCloudAnalyzer(endpoint: string, getToken: () => Promise<string | null>): CloudAnalyzer {
  const call = async (path: string, init?: RequestInit) => {
    const token = await getToken()
    const res = await fetch(`${endpoint.replace(/\/$/, '')}${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...init?.headers },
    })
    if (!res.ok) throw new Error(`cloud analyze: HTTP ${res.status}`)
    return (await res.json()) as CloudAnalyzeResponse
  }
  return {
    submit: (req) => call('/analyze', { method: 'POST', body: JSON.stringify(req) }),
    poll: (jobId) => call(`/jobs/${encodeURIComponent(jobId)}`),
  }
}

/** Placeholder used until the endpoint exists: always reports that the cloud path is off. */
export const cloudDisabled: CloudAnalyzer = {
  submit: async () => ({ jobId: '', status: 'error', error: 'cloud analysis is not configured' }),
  poll: async () => ({ jobId: '', status: 'error', error: 'cloud analysis is not configured' }),
}
