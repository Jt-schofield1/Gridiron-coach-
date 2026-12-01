/**
 * Standalone dev harness for the 3D sim (open /lab/sim3d.html with `npm run dev`).
 * ?play=0|1 picks the starter play (0 inside zone, 1 slant), ?cam=<preset>, ?paused=1, ?fps=1.
 * Exposes window.__sim3d for Playwright.
 */
import { StrictMode, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/archivo/wdth.css'
import '@fontsource/graduate'
import '../index.css'
import { starterPlays } from '../playbook/formations'
import type { Play } from '../playbook/model'
import Sim3DPage, { type Sim3DApi } from './Sim3DPage'
import type { CameraPreset } from './camera'

const q = new URLSearchParams(location.search)
const plays = starterPlays('spread', '43').map((p, i) => ({ ...p, id: `starter-${i}`, createdAt: 0, updatedAt: 0 }) as Play)
const which = Math.min(1, Math.max(0, Number(q.get('play') ?? 1)))

function Harness() {
  const api = useRef<Sim3DApi | null>(null)
  ;(window as unknown as { __sim3d: typeof api }).__sim3d = api
  return (
    <div className="h-dvh w-full">
      <Sim3DPage play={plays[which]} opposing={plays[2]} teamName={q.get('team') ?? 'Eagles'}
        initialCamera={(q.get('cam') as CameraPreset) ?? 'broadcast'} autoPlay={q.get('paused') !== '1'} apiRef={api} showFps={q.get('fps') === '1'} />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><Harness /></StrictMode>)
