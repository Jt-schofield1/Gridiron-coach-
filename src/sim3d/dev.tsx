/**
 * Standalone dev harness for the 3D sim (open /lab/sim3d.html with `npm run dev`).
 * ?play=0|1 picks the starter play (0 inside zone, 1 slant), or ?lib=<library offense id> a library play;
 * ?def=<front>:<coverage>:<pressure> the defense call (?def=saved: the starter defense), ?cam=<preset>, ?paused=1, ?fps=1.
 * Exposes window.__sim3d for Playwright.
 */
import { StrictMode, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/archivo/wdth.css'
import '@fontsource/graduate'
import '../index.css'
import { starterPlays } from '../playbook/formations'
import { offenseById } from '../playbook/library'
import type { DefenseCall, Play } from '../playbook/model'
import Sim3DPage, { type Sim3DApi } from './Sim3DPage'
import type { CameraPreset } from './camera'

const q = new URLSearchParams(location.search)
const plays = starterPlays('spread', '43').map((p, i) => ({ ...p, id: `starter-${i}`, createdAt: 0, updatedAt: 0 }) as Play)
const which = Math.min(1, Math.max(0, Number(q.get('play') ?? 1)))
const lib = q.get('lib') ? offenseById(q.get('lib')!) : undefined
const play: Play = lib ? { ...lib, id: 'lib', createdAt: 0, updatedAt: 0 } as Play : plays[which]
const defQ = q.get('def')
const [front, coverage, pressure] = (defQ ?? '').split(':')
const initialDefense: DefenseCall | null | undefined = defQ === 'saved' ? null : defQ ? { front, coverage: coverage ?? 'c3s', pressure: pressure ?? 'none' } : undefined

function Harness() {
  const api = useRef<Sim3DApi | null>(null)
  ;(window as unknown as { __sim3d: typeof api }).__sim3d = api
  return (
    <div className="h-dvh w-full">
      <Sim3DPage play={play} opposing={plays[2]} initialDefense={initialDefense} teamName={q.get('team') ?? 'Eagles'}
        initialCamera={(q.get('cam') as CameraPreset) ?? 'broadcast'} autoPlay={q.get('paused') !== '1'} apiRef={api} showFps={q.get('fps') === '1'} />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><Harness /></StrictMode>)
