/**
 * Assignment tests: every library play against several defenses, checking that each player does
 * what his rule says (blocks the man the rule names, pulls through the hole, climbs off combos,
 * drops to depth on time; defenders align and play their fits / zones / man / pressures).
 */
import { describe, expect, it } from 'vitest'
import type { DefenseCall, Play } from '../playbook/model'
import { OFFENSE_CATALOG, offenseById, buildOffense } from '../playbook/library/offense'
import { buildDefense, alignDefenders } from '../playbook/library/defense'
import { analyzeFormation, gapX } from '../playbook/library/analyze'
import { DT, FLAG, STRIDE, maxSpeedFor, samplePlayer, simulate, type SimResult } from './sim'
import { classify } from './blocking'
import { describeAssignment } from './assign'

const stamp = (p: Omit<Play, 'id' | 'createdAt' | 'updatedAt'>, id: string) => ({ ...p, id, createdAt: 0, updatedAt: 0 }) as Play
const call = (s: string): DefenseCall => { const [front, coverage, pressure] = s.split(':'); return { front, coverage, pressure } }
const DEFENSES = ['43-over:c3s:none', '34:c2:none', '425:c4:mike', '46:c1r:none']

function run(offId: string, def: string, opts: Partial<Parameters<typeof simulate>[2]> = {}) {
  const o = stamp(offenseById(offId)!, 'o')
  const d = stamp(buildDefense(call(def), o), 'd')
  return simulate(o, d, opts)
}
const idx = (s: SimResult, team: 'O' | 'D', id: string) => s.players.findIndex((p) => p.team === team && p.id === id)
const at = (s: SimResult, i: number, t: number) => samplePlayer(s, i, t)
const engaged = (s: SimResult, a: number, b: number, by = 9) => s.events.some((e) => e.kind === 'engage' && e.a === a && e.b === b && e.t <= by)
const passT = (s: SimResult) => s.events.find((e) => e.kind === 'pass')?.t ?? Infinity

describe('library plays x defenses: generic assignment checks', () => {
  const plays = OFFENSE_CATALOG
  it(`every one of the ${plays.length} library plays runs against ${DEFENSES.length} defenses and every player executes`, () => {
    let blocksChecked = 0, engagedOk = 0, pullsChecked = 0, pullsOk = 0
    for (const e of plays) for (const def of DEFENSES) {
      const s = run(e.id, def)
      const tag = `${e.name} vs ${def}`
      // 22 players, finite, ends with a result
      expect(s.players.length, tag).toBe(22)
      expect(['tackle', 'touchdown', 'out', 'incomplete', 'time']).toContain(s.result.kind)
      // the defense was re-aligned against this formation (every defender at his rule spot)
      const f = analyzeFormation(s.offense.players)
      const want = alignDefenders(f, s.defense.players)
      for (const p of want) {
        const i = idx(s, 'D', p.id)
        expect(Math.hypot(s.players[i].start.x - p.at.x, s.players[i].start.y - p.at.y), `${p.id} aligned in ${tag}`).toBeLessThan(0.01)
      }
      // every rule blocker got an assignment and blocked someone; on runs, linemen with a target engage him
      const ol = s.blocks.filter((b) => ['LT', 'LG', 'C', 'RG', 'RT'].includes(s.players[b.i].id))
      expect(ol.length, tag).toBe(5)
      if (e.type === 'run') {
        for (const b of ol) {
          if (b.target < 0 || b.kind === 'cut') continue
          if (['pull', 'trap'].includes(b.kind)) {
            // pullers block their man or the first defender who shows in the hole, unless the play is over first
            const end = Math.min(s.tackle?.t ?? 9, 3)
            // ... or, with nobody left in the hole, he turns up through it at his landmark (and climbs)
            const lm = s.players[b.i].actions[0].path.at(-1)!
            let through = false
            for (let t = 0.3; t <= end + 0.4; t += 0.05) { const p = at(s, b.i, t); if (p.y > 0 && Math.abs(p.x - lm.x) < 2.5) through = true }
            const hit = s.events.some((x) => x.kind === 'engage' && x.a === b.i && x.t <= end) || through
            if (!hit && process.env.MISS) process.stderr.write(`MISSPULL ${tag} ${s.players[b.i].id}\n`)
            pullsChecked++
            if (hit || end < 1.6) pullsOk++
            continue
          }
          blocksChecked++
          const firstOrSecond = engaged(s, b.i, b.target, 3) || (b.second >= 0 && engaged(s, b.i, b.second, 3.5))
          if (firstOrSecond) engagedOk++
          else if (process.env.MISS) process.stderr.write(`MISS ${tag} ${s.players[b.i].id} ${b.kind} -> ${s.players[b.target].id}\n`)
        }
      }
      // route runners stay on their drawn route until the ball is thrown (stem point reached on time)
      for (const p of s.players) {
        if (p.team !== 'O') continue
        const r = p.actions[0]
        if (!r || r.kind !== 'route' || !r.path.length) continue
        const i = s.players.indexOf(p)
        const stem = r.path[0]
        const d0 = Math.hypot(stem.x - p.start.x, stem.y - p.start.y)
        const tReach = d0 / 6 + 0.6
        if (tReach >= Math.min(passT(s), (s.tackle?.t ?? 9)) - 0.1) continue
        let best = Infinity
        for (let t = 0; t <= tReach; t += 0.05) { const q = at(s, i, t); best = Math.min(best, Math.hypot(q.x - stem.x, q.y - stem.y)) }
        expect(best, `${p.id} reaches his stem in ${tag}`).toBeLessThan(0.35)
      }
    }
    // at the point of attack nearly every lineman blocks exactly the defender his rule named
    expect(engagedOk / blocksChecked).toBeGreaterThan(0.85)
    expect(pullsOk / pullsChecked).toBeGreaterThan(0.85)
  }, 60_000)

  it('no teleporting: nobody exceeds his position\'s top speed in any frame', () => {
    for (const e of plays) for (const def of DEFENSES.slice(0, 2)) {
      const s = run(e.id, def)
      const n = s.players.length
      for (let i = 0; i < n; i++) {
        const vmax = maxSpeedFor(s.players[i].pos, 0) * 1.0001
        let worst = 0
        for (let f = 1; f < s.frameCount; f++) {
          const a = ((f - 1) * n + i) * STRIDE, b = (f * n + i) * STRIDE
          const down = (s.frames[b + 5] & FLAG.down) !== 0
          const v = Math.hypot(s.frames[b] - s.frames[a], s.frames[b + 1] - s.frames[a + 1]) / DT
          if (!down) worst = Math.max(worst, v)
        }
        // pre-snap motion players can use their own (higher) action speed
        const own = Math.max(...s.players[i].actions.map((x) => x.speed ?? 0), 0) * 1.2
        expect(worst, `${s.players[i].key} in ${e.name} vs ${def}`).toBeLessThanOrEqual(Math.max(vmax, own) + 1e-3)
      }
    }
  }, 60_000)

  it('is deterministic for rule plays', () => {
    for (const id of ['off:i-right:Power:R', 'off:gun-trips-rt:Four Verts:R', 'off:gun-trips-rt:Zone Read:L']) {
      const a = run(id, '425:c4:fire'), b = run(id, '425:c4:fire')
      expect(a.frames).toEqual(b.frames)
      expect(a.events).toEqual(b.events)
    }
  })
})

describe('offensive line rules', () => {
  it('Power: backside guard pulls behind the line through the hole and wraps up on a backer; the back kicks out the end man', () => {
    for (const def of DEFENSES) {
      const s = run('off:i-right:Power:R', def)
      const lg = idx(s, 'O', 'LG'), fb = idx(s, 'O', 'FB')
      const pull = s.blocks.find((b) => b.i === lg)!
      expect(pull.kind).toBe('pull')
      // pull flag while crossing; stays behind the line until he is past the center
      let pulled = false, crossedBehind = true, upAt = NaN
      for (let t = 0.05; t < 2.8; t += 0.05) {
        const q = at(s, lg, t)
        if (q.flags & FLAG.pull) pulled = true
        if (q.x < 0.5 && q.y > 0.2) crossedBehind = false
        if (Number.isNaN(upAt) && q.y > 0) upAt = q.x
      }
      expect(pulled, def).toBe(true)
      expect(crossedBehind, def).toBe(true)
      // turns up in the hole: outside the tackle (TE down block), inside the kick-out
      // (vs a blitz he takes the first backer who shows inside: that is still his wrap rule)
      if (def.endsWith(':none')) expect(upAt, def).toBeGreaterThan(3.5)
      expect(upAt, def).toBeLessThan(9.5)
      // wraps for a backer (second-level defender), and the fullback kicks an end man
      if (pull.target >= 0) expect(classify({ i: pull.target, id: '', p: s.players[pull.target].start }, 0), def).not.toBe('DB')
      const kick = s.blocks.find((b) => b.i === fb)!
      expect(kick.kind).toBe('kick')
      if (kick.target >= 0) expect(s.players[kick.target].start.x, def).toBeGreaterThan(4)
    }
  })

  it('Counter GT: guard kicks out the end man, tackle wraps for the backer', () => {
    for (const def of DEFENSES) {
      const s = run('off:i-right:Counter GT:R', def)
      const g = s.blocks.find((b) => s.players[b.i].id === 'LG')!, t = s.blocks.find((b) => s.players[b.i].id === 'LT')!
      expect(g.finish).toBe('kick')
      expect(t.finish).toBe('wrap')
      if (g.target >= 0) expect(s.players[g.target].start.x, def).toBeGreaterThan(4)
      if (t.target >= 0) expect(s.players[t.target].start.y, def).toBeGreaterThan(2.2)
      // the tackle gets across -- unless a penetrator crossed his face and he took him (first color)
      const lt = idx(s, 'O', 'LT')
      const tookPenetrator = s.events.some((e) => e.kind === 'engage' && e.a === lt && e.t < 1.6)
      if (!tookPenetrator) expect(at(s, lt, 1.6).x, def).toBeGreaterThan(0)
    }
  })

  it('Trap: the backside guard traps the first down lineman past the center and engages him', () => {
    for (const def of DEFENSES) {
      const s = run('off:i-right:Trap:R', def)
      const b = s.blocks.find((x) => s.players[x.i].id === 'LG')!
      expect(b.kind).toBe('trap')
      expect(b.target, def).toBeGreaterThanOrEqual(0)
      const d = s.players[b.target]
      expect(d.start.x, def).toBeGreaterThan(0.3)
      expect(d.start.y, def).toBeLessThan(2.2)
      // inside the tackle (1- / 3-technique) the trap lands; a 5-technique who plays upfield is chased down the line
      const rt = s.players.find((p) => p.team === 'O' && p.id === 'RT')!.start.x
      const blitzer = s.events.some((e) => e.kind === 'engage' && e.a === b.i && s.defense.players.find((p) => p.id === s.players[e.b!].id)?.rule?.job.kind === 'blitz')
      const over = (s.tackle?.t ?? 9) < 1.6 // a blitz in the hole made the tackle before the trap could arrive
      if (d.start.x < rt) expect(engaged(s, b.i, b.target, 2.5) || blitzer || over, def).toBe(true)
      else {
        let close = Infinity
        for (let t = 0.5; t < 2.5; t += 0.05) { const p = at(s, b.i, t), q = at(s, b.target, t); close = Math.min(close, Math.hypot(p.x - q.x, p.y - q.y)) }
        expect(close, def).toBeLessThan(3.5)
      }
    }
  })

  it('Power / Counter: no two blockers share a man; the wrapping puller owns the playside backer and the uncovered down blocker climbs backside', () => {
    for (const id of ['off:i-right:Power:R', 'off:strong-i-rt:Power:R', 'off:i-right:Counter GT:R', 'off:gun-yoff-rt:Power:R']) for (const def of DEFENSES) {
      const s = run(id, def)
      const line = s.blocks.filter((b) => ['LT', 'LG', 'C', 'RG', 'RT', 'Y', 'FB', 'H'].includes(s.players[b.i].id) && b.target >= 0 && b.kind !== 'combo' && b.kind !== 'double')
      const targets = line.map((b) => b.target)
      expect(new Set(targets).size, `${id} vs ${def}: ${line.map((b) => `${s.players[b.i].id}->${s.players[b.target].id}`).join(' ')}`).toBe(targets.length)
      const wrap = s.blocks.find((b) => b.kind === 'pull' && b.finish !== 'kick')
      if (!wrap || wrap.target < 0) continue
      const pl = s.players[wrap.target]
      // a backer when there is one near the hole, otherwise a box defender -- never a deep player
      expect(pl.start.y, `${id} vs ${def}: wrap on ${pl.id}`).toBeLessThan(12)
      const climb = s.blocks.find((b) => b.kind === 'down' && b.target >= 0 && s.players[b.target].start.y > 2.2)
      if (climb && def.startsWith('43')) expect((s.players[climb.target].start.x - pl.start.x) * wrap.ps, `${id} vs ${def}: the climber goes backside of the puller's man`).toBeLessThan(0)
      // the coach-facing assignment card says what the rule engine decided
      expect(describeAssignment(s, wrap.i)[0]).toMatch(/^Pull (right|left).*block #\d+/)
    }
  })

  it('a pulling lineman opens his hips to the play side: he never turns his back to the line', () => {
    for (const id of ['off:i-right:Power:R', 'off:i-left:Power:L', 'off:i-right:Counter GT:R', 'off:i-right:Trap:R']) {
      const s = run(id, '43-over:c3s:none')
      for (const b of s.blocks.filter((x) => x.kind === 'pull' || x.kind === 'trap')) {
        for (let t = 0; t < 1.2; t += 0.05) {
          const p = samplePlayer(s, b.i, t)
          if (!(p.flags & FLAG.pull)) continue
          expect(Math.abs(p.heading) * 180 / Math.PI, `${id} ${s.players[b.i].id} at ${t.toFixed(2)}`).toBeLessThan(115)
        }
      }
    }
  })

  it('Inside zone: covered linemen take the man on them; uncovered linemen combo and climb to a backer', () => {
    for (const def of DEFENSES) {
      const s = run('off:i-right:Inside Zone:R', def)
      let combos = 0
      for (const b of s.blocks.filter((x) => x.kind === 'zone' && ['LT', 'LG', 'C', 'RG', 'RT'].includes(s.players[x.i].id))) {
        if (b.second < 0) continue
        combos++
        // first on the down lineman, then up to the backer
        let help = Infinity
        for (let t = 0.3; t <= 0.9; t += 0.05) { const p = at(s, b.i, t), q = at(s, b.target, t); help = Math.min(help, Math.hypot(p.x - q.x, p.y - q.y)) }
        expect(help, `${s.players[b.i].id} helps on the combo vs ${def}`).toBeLessThan(1.6)
        const lb = s.players[b.second]
        expect(lb.start.y, def).toBeGreaterThan(2.2)
        let closest = Infinity
        for (let t = 0.8; t < 2.6; t += 0.05) { const p = at(s, b.i, t), q = at(s, b.second, t); closest = Math.min(closest, Math.hypot(p.x - q.x, p.y - q.y)) }
        // he reaches the second level, and gets to his backer unless a teammate (the lead back) already has him
        expect(at(s, b.i, 2.4).y, `${s.players[b.i].id} climbs vs ${def}`).toBeGreaterThan(1.0)
        const takenByOther = s.events.some((e) => e.kind === 'engage' && e.b === b.second && e.a !== b.i)
        if (!takenByOther) expect(closest, `${s.players[b.i].id} climbs to ${lb.id} vs ${def}`).toBeLessThan(1.6)
      }
      expect(combos, def).toBeGreaterThan(0)
    }
  })

  it('Duo: double teams on both sides, one blocker climbs off each', () => {
    const s = run('off:ace-twins-rt:Duo:R', '43-over:c3s:none')
    const pairs = s.blocks.filter((b) => b.kind === 'combo')
    expect(pairs.length).toBe(4)
    expect(pairs.filter((b) => b.second >= 0).length).toBe(2)
    for (const b of pairs.filter((x) => x.second >= 0)) {
      const p = at(s, b.i, 2.0), q = at(s, b.second, 2.0)
      expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeLessThan(2.5)
    }
  })

  it('Pass pro picks up a T-E twist: the looping end is blocked by a lineman, not left free', () => {
    const s = run('off:gun-doubles:Smash:R', '43-over:c3s:te-twist')
    const de = idx(s, 'D', 'DE_S')
    const olBlockers = s.events.filter((e) => e.kind === 'engage' && e.b === de && ['LT', 'LG', 'C', 'RG', 'RT'].includes(s.players[e.a!].id))
    expect(olBlockers.length).toBeGreaterThan(0)
    // QB is not sacked before he throws
    expect(s.events.find((e) => e.kind === 'pass')).toBeDefined()
  })

  it('QB drops to the drawn depth on time (3-step / 5-step, gun and under center)', () => {
    for (const [id, depth, by] of [['off:i-right:Quick:R', 5, 1.3], ['off:gun-doubles:Smash:R', 7.5, 1.6], ['off:gun-trips-rt:Four Verts:R', 7.5, 1.6]] as const) {
      const s = run(id, '43-over:c3s:none')
      const q = at(s, idx(s, 'O', 'QB'), by)
      expect(q.y, id).toBeLessThanOrEqual(-depth + 0.4)
      expect(passT(s), id).toBeGreaterThanOrEqual(by - 0.4)
    }
  })
})

describe('defensive rules', () => {
  it('Cover 3 vs Four Verts: corners and free safety carry the verticals in their thirds', () => {
    const s = run('off:gun-doubles:Four Verts:R', '43-over:c3s:none')
    const T = Math.min(passT(s), 2.2)
    for (const id of ['CB_W', 'CB_S', 'FS']) expect(at(s, idx(s, 'D', id), T).y, id).toBeGreaterThan(11)
    const cbw = at(s, idx(s, 'D', 'CB_W'), T), cbs = at(s, idx(s, 'D', 'CB_S'), T), fs = at(s, idx(s, 'D', 'FS'), T)
    expect(cbw.x).toBeLessThan(fs.x)
    expect(cbs.x).toBeGreaterThan(fs.x)
  })

  it('Cover 2 vs Four Verts: two safeties split the field in halves, corners squat then sink under #1', () => {
    const s = run('off:gun-doubles:Four Verts:R', '43-over:c2:none')
    const T = Math.min(passT(s), 2.0)
    const fs = at(s, idx(s, 'D', 'FS'), T), ss = at(s, idx(s, 'D', 'SS'), T)
    expect(fs.y).toBeGreaterThan(12)
    expect(ss.y).toBeGreaterThan(12)
    expect(Math.sign(fs.x)).not.toBe(Math.sign(ss.x))
    const cb = at(s, idx(s, 'D', 'CB_S'), T)
    expect(cb.y).toBeGreaterThan(4)
    expect(cb.y).toBeLessThan(14)
  })

  it('Cover 3 corner sinks with #2 vertical when #1 runs short (Smash: hitch + corner)', () => {
    const s = run('off:gun-doubles:Smash:R', '43-over:c3s:none')
    const T = 2.0
    const cb = at(s, idx(s, 'D', 'CB_S'), T)
    const r1 = at(s, idx(s, 'O', 'Z'), T), r2 = at(s, idx(s, 'O', 'Y'), T)
    expect(Math.hypot(cb.x - r2.x, cb.y - r2.y)).toBeLessThan(Math.hypot(cb.x - r1.x, cb.y - r1.y))
    expect(cb.y).toBeGreaterThan(r1.y + 3)
  })

  it('Quarters safety reads #2: vertical = he carries him; the safety stays on top of the seam', () => {
    const s = run('off:gun-doubles:Four Verts:R', '425:c4:none')
    const T = Math.min(passT(s), 2.0)
    const f = analyzeFormation(s.offense.players)
    const two = f.rec[f.strength][1]
    const ss = at(s, idx(s, 'D', 'SS'), T), r2 = at(s, idx(s, 'O', two.id), T)
    expect(Math.hypot(ss.x - r2.x, ss.y - r2.y)).toBeLessThan(4)
    expect(ss.y).toBeGreaterThan(r2.y - 0.5)
  })

  it('Curl / flat defender widens to the flat route (Stick: #3 to the flat)', () => {
    const s = run('off:gun-trips-rt:Stick:R', '43-over:c3s:none')
    const ssI = idx(s, 'D', 'SS')
    const flat = s.players.find((p) => p.team === 'O' && p.actions[0]?.kind === 'route' && (p.actions[0].path.at(-1)?.y ?? 9) < 3.5 && p.actions[0].path.at(-1)!.x > 8)!
    const T = 1.8
    const a = at(s, ssI, T), b = at(s, s.players.indexOf(flat), T)
    const a0 = s.players[ssI].start, b0 = flat.start
    expect((a.x - a0.x) * Math.sign(b0.x)).toBeGreaterThan(4.5) // widened with the flat
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(Math.hypot(a0.x - b.x, a0.y - b.y) - 3)
  })

  it('Man coverage: 2-Man corners trail underneath their receivers, Cover 0 has no deep defender', () => {
    const s = run('off:gun-doubles:Four Verts:R', '43-over:c2m:none')
    const T = Math.min(passT(s), 1.8)
    const cb = at(s, idx(s, 'D', 'CB_S'), T), z = at(s, idx(s, 'O', 'Z'), T)
    expect(cb.y).toBeLessThan(z.y + 0.3)
    expect(Math.hypot(cb.x - z.x, cb.y - z.y)).toBeLessThan(3.5)
    const c0 = run('off:gun-doubles:Four Verts:R', '43-over:c0:none')
    const deepest = Math.max(...c0.players.filter((p) => p.team === 'D').map((p) => at(c0, c0.players.indexOf(p), 0.6).y))
    expect(deepest).toBeLessThan(9)
  })

  it('Pressures: Mike blitz through the A gap, fire zone end drops, corner blitz off the edge', () => {
    const m = run('off:gun-doubles:Smash:R', '43-over:c3s:mike')
    const mike = at(m, idx(m, 'D', 'MIKE'), 1.0)
    expect(mike.y).toBeLessThan(1.0)
    expect(Math.abs(mike.x)).toBeLessThan(3)
    const fz = run('off:gun-doubles:Smash:R', '43-over:c3s:fire')
    expect(at(fz, idx(fz, 'D', 'DE_W'), 1.8).y).toBeGreaterThan(4)
    const cb = run('off:gun-doubles:Smash:R', '43-over:c3s:corner')
    const c = at(cb, idx(cb, 'D', 'CB_W'), 1.8), x = at(cb, idx(cb, 'O', 'X'), 1.8)
    expect(c.y).toBeLessThan(1.5)
    expect(Math.abs(c.x)).toBeLessThan(Math.abs(x.x) - 5) // came off the edge, not with the receiver
  })

  it('Contain rushers stay outside the QB on pass plays', () => {
    const s = run('off:gun-doubles:Smash:R', '43-over:c3s:none')
    const q = at(s, idx(s, 'O', 'QB'), 1.4)
    const f = s.formation!
    for (const [id, side] of [['DE_S', f.strength], ['DE_W', -f.strength]] as const) {
      const d = at(s, idx(s, 'D', id), 1.4)
      expect((d.x - q.x) * side, id).toBeGreaterThan(-0.3)
    }
  })

  it('Run fits: backers fill their gaps on inside zone (Mike to his A gap, flowing with the ball)', () => {
    const s = run('off:i-right:Inside Zone:R', '43-over:c3s:none')
    const f = s.formation!
    const mike = at(s, idx(s, 'D', 'MIKE'), 0.9)
    expect(Math.abs(mike.x - gapX(f, 'A', f.strength))).toBeLessThan(2.5)
    expect(mike.y).toBeLessThan(4.5) // downhill, not dropping
  })

  it('Force player keeps outside leverage on the toss (ball carrier never gets outside him untouched)', () => {
    const s = run('off:i-right:Toss:R', '43-over:c3s:none')
    const sam = idx(s, 'D', 'SAM'), rb = idx(s, 'O', 'RB')
    for (let t = 0.6; t < Math.min(2.0, s.tackle?.t ?? 2); t += 0.1) {
      const a = at(s, sam, t), b = at(s, rb, t)
      if (b.y > 0 && !(a.flags & FLAG.engaged)) expect(a.x, `t=${t.toFixed(1)}`).toBeGreaterThan(b.x - 1.5)
    }
  })

  it('Spill vs squeeze: a spilling end wrong-arms the kick-out (ends up inside the blocker), a squeezing one stays outside', () => {
    const o = stamp(buildOffense('i-right', 'Power', 'R')!, 'o')
    const base = buildDefense(call('43-over:c3s:none'), o)
    const kicker = (spill: 'spill' | 'squeeze') => {
      const d = stamp({ ...base, players: base.players.map((p) => (p.rule ? { ...p, rule: { ...p.rule, fit: { ...p.rule.fit, vsPull: spill } } } : p)) }, 'd')
      const s = simulate(o, d)
      const fb = s.blocks.find((b) => s.players[b.i].id === 'FB')!
      const e = s.events.find((x) => x.kind === 'engage' && x.a === fb.i)
      expect(e, spill).toBeDefined()
      const t = e!.t + 0.3
      return at(s, e!.b!, t).x - at(s, fb.i, t).x
    }
    expect(kicker('spill')).toBeLessThan(0) // defender inside (toward the ball) of the kick-out blocker
    expect(kicker('squeeze')).toBeGreaterThan(0)
  })

  it('Zone read: the QB keeps when the read end crashes and gives when he stays home (rule edited by the coach)', () => {
    const o = stamp(offenseById('off:gun-trips-rt:Zone Read:L')!, 'o')
    const base = buildDefense(call('43-over:c3s:none'), o)
    const give = simulate(o, stamp(base, 'd'))
    expect(give.option?.kind).toBe('give')
    const read = give.players[give.option!.read]
    // coach edits that end's rule: squeeze the B gap (crash) instead of holding the C gap
    const crash = stamp({ ...base, players: base.players.map((p) => (p.id === read.id ? { ...p, rule: { ...p.rule!, fit: { ...p.rule!.fit, gap: 'A' as const } } } : p)) }, 'd')
    const keep = simulate(o, crash)
    expect(keep.option?.kind).toBe('keep')
    expect(keep.players[keep.tackle?.carrier ?? idx(keep, 'O', 'QB')].id).toBe('QB')
  })

  it('Play-action: backers step up on the run fake before dropping', () => {
    const s = run('off:i-right:PA Boot:R', '43-over:c3s:none')
    const mike = idx(s, 'D', 'MIKE')
    const y0 = s.players[mike].start.y
    let minY = Infinity
    for (let t = 0.3; t < 1.2; t += 0.05) minY = Math.min(minY, at(s, mike, t).y)
    expect(minY).toBeLessThan(y0 - 0.8)
    expect(s.read.run).toBe(true)
  })
})
