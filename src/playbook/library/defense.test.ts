import { describe, expect, it } from 'vitest'
import { OFFENSE_FORMATIONS } from '../formations'
import { analyzeFormation, olAt, recN, techX } from './analyze'
import { COVERAGES, FRONTS, PRESSURES, SCHEME_DEFAULT_CALL, allCalls, buildDefense, callRules } from './defense'
import { SCHEMES } from '../formations'

const looks = Object.entries(OFFENSE_FORMATIONS).map(([name, mk]) => ({ name, players: mk() }))

describe('defensive library', () => {
  it('every onboarding defensive scheme has a base call the sim can run', () => {
    for (const s of SCHEMES.defense) {
      const call = SCHEME_DEFAULT_CALL[s.id]
      expect(call, s.id).toBeDefined()
      expect(FRONTS.some((f) => f.id === call.front)).toBe(true)
      expect(COVERAGES.some((c) => c.id === call.coverage)).toBe(true)
      expect(buildDefense(call).players.length).toBe(11)
    }
  })

  it('every front x coverage x pressure builds 11 legal, onside defenders against every formation', () => {
    for (const call of allCalls()) {
      for (const look of looks) {
        const d = buildDefense(call, look)
        expect(d.players.length, `${d.name} vs ${look.name}`).toBe(11)
        expect(new Set(d.players.map((p) => p.id)).size).toBe(11)
        for (const p of d.players) {
          expect(p.at.y, `${p.id} onside in ${d.name}`).toBeGreaterThanOrEqual(0.8)
          expect(Math.abs(p.at.x)).toBeLessThan(26.7)
          expect(p.rule).toBeTruthy()
          expect(p.actions.length).toBeGreaterThan(0)
        }
        // nobody stacked on top of a teammate
        for (let i = 0; i < 11; i++) for (let j = i + 1; j < 11; j++) {
          const a = d.players[i].at, b = d.players[j].at
          expect(Math.hypot(a.x - b.x, a.y - b.y), `${d.players[i].id}/${d.players[j].id} ${d.name} vs ${look.name}`).toBeGreaterThan(1.0)
        }
      }
    }
  })

  it('down linemen line up on their technique (4-3 Over: 3-tech on the strong guard\'s outside shoulder)', () => {
    for (const look of looks) {
      const f = analyzeFormation(look.players)
      const d = buildDefense({ front: '43-over', coverage: 'c3s', pressure: 'none' }, look)
      const three = d.players.find((p) => p.id === 'DT_S')!
      expect(three.at.x).toBeCloseTo(techX(f, '3', f.strength), 0)
      expect(Math.sign(three.at.x - olAt(f, 'G', f.strength).x)).toBe(f.strength)
      expect(three.at.y).toBeLessThan(1.5)
      const nose = d.players.find((p) => p.id === 'DT_W')!
      expect(Math.sign(nose.at.x - f.center.x)).toBe(-f.strength)
    }
  })

  it('coverage shells: deep defenders by coverage', () => {
    const deepCount = (cov: string) => callRules({ front: '43-over', coverage: cov, pressure: 'none' })
      .filter((r) => r.rule.job.kind === 'zone' && ['deep3', 'deepMid', 'half', 'quarter', 'quarterSafety', 'tampa'].includes((r.rule.job as { zone: string }).zone)).length
    expect(deepCount('c0')).toBe(0)
    expect(deepCount('c1r')).toBe(1)
    expect(deepCount('c2')).toBe(2)
    expect(deepCount('t2')).toBe(3) // two halves + the Mike in the deep middle
    expect(deepCount('c3s')).toBe(3)
    expect(deepCount('c3b')).toBe(3)
    expect(deepCount('c4')).toBe(4)
    expect(deepCount('c2m')).toBe(2)
    expect(deepCount('c6')).toBe(3)
  })

  it('Cover 3: corners on the outside third landmarks deep, free safety in the middle', () => {
    for (const look of looks) {
      const d = buildDefense({ front: '43-over', coverage: 'c3s', pressure: 'none' }, look)
      const fs = d.players.find((p) => p.id === 'FS')!
      expect(fs.at.y).toBeGreaterThanOrEqual(12)
      expect(Math.abs(fs.at.x)).toBeLessThan(3)
      for (const id of ['CB_W', 'CB_S']) expect(d.players.find((p) => p.id === id)!.at.y).toBeGreaterThanOrEqual(6)
    }
  })

  it('man coverages: every eligible receiver has exactly one defender on him', () => {
    for (const front of FRONTS) for (const cov of ['c0', 'c1r', 'c2m']) {
      for (const look of looks) {
        const f = analyzeFormation(look.players)
        const rules = callRules({ front: front.id, coverage: cov, pressure: 'none' })
        const covered = new Map<string, number>()
        for (const { rule } of rules) {
          if (rule.job.kind !== 'man') continue
          const j = rule.job
          const side = j.side === 'S' ? f.strength : -f.strength
          const tgt = j.n === 'back' ? f.backs[0] : recN(f, side, j.n)
          if (tgt) covered.set(tgt.id, (covered.get(tgt.id) ?? 0) + 1)
        }
        const elig = [...f.rec[-1], ...f.rec[1], ...f.backs.slice(0, 1)]
        for (const r of elig) {
          // receivers beyond #3 / a second back are the robber's or the blitz's problem in Cover 1 / 0
          const n = (f.rec[Math.sign(r.at.x - f.center.x) || 1] ?? []).indexOf(r) + 1
          if (n > 2 && cov !== 'c0') continue
          if (n > 3) continue
          expect(covered.get(r.id) ?? 0, `${r.id} in ${front.name} ${cov} vs ${look.name}`).toBeGreaterThanOrEqual(1)
        }
        for (const [id, c] of covered) expect(c, `${id} double-manned in ${front.name} ${cov} vs ${look.name}`).toBe(1)
      }
    }
  })

  it('pressures change the jobs they say they change', () => {
    const job = (pressure: string, id: string) => callRules({ front: '43-over', coverage: 'c3s', pressure }).find((r) => r.id === id)!.rule.job
    expect(job('mike', 'MIKE').kind).toBe('blitz')
    expect(job('will', 'WILL').kind).toBe('blitz')
    expect(job('fire', 'DE_W')).toMatchObject({ kind: 'zone', zone: 'hookCurl' })
    expect(job('corner', 'CB_W').kind).toBe('blitz')
    expect(job('te-twist', 'DE_S')).toMatchObject({ kind: 'rush', stunt: { gap: 'B' } })
    expect(job('slant-s', 'DT_S')).toMatchObject({ kind: 'rush', gap: 'C' })
    expect(PRESSURES.length).toBeGreaterThanOrEqual(8)
    expect(FRONTS.length).toBe(8)
    expect(COVERAGES.length).toBe(9)
  })
})
