/**
 * Blocking rules (pure): who each blocker blocks, resolved at the snap from the block kind on his
 * action and the defense's actual alignment. Deterministic: same alignment, same assignments.
 *
 *   zone   covered (DL on / playside of you) = block him; uncovered = help the playside teammate on
 *          his down lineman (combo) and climb to the backer
 *   reach  DL on or playside of you; else the playside backer
 *   down   first DL inside of you (toward the back side); climb = go straight to the backer
 *   drive  man over you (DL within a yard, else the backer over you); climb = backer
 *   cut    DL in front / backside gap of you (cut him down)
 *   combo  two blockers on the DL between them; the `climb` one leaves for the backer
 *   double two blockers on the DL between them, nobody climbs
 *   trap   first DL past the center on the play side (left unblocked on purpose)
 *   pull   finish kick: end man on the line outside the last down block; wrap / lead: playside backer
 *   kick   end man on the line on the play side
 *   lead   playside backer at the hole (isolation)
 *   arc    first defender outside the end man (force / apex player)
 *   wham   interior DL nearest the landmark
 *   pass   big-on-big at the snap; the sim keeps re-targeting rushers in his zone (stunts, blitzes)
 */
import type { Action, BlockKind, Vec } from '../playbook/model'

export interface BlockerIn { i: number; id: string; p: Vec; act: Action; isOL: boolean }
export interface DefenderIn { i: number; id: string; p: Vec }

export interface BlockAssign {
  i: number
  kind: BlockKind
  /** play side sign (+1 = right) */
  ps: number
  /** defender to block first (-1 = nobody yet: pass sets wait, cut-off blocks hold the gap) */
  target: number
  /** combo / zone climb / down-climb: the second-level defender to climb to (-1 none) */
  second: number
  /** seconds after the snap to leave the first target for the second (combo) */
  climbAt?: number
  /** combo / double partner blocker index */
  partner?: number
  finish?: Action['finish']
}

const OL_ORDER = ['LT', 'LG', 'C', 'RG', 'RT']

export function classify(d: DefenderIn, centerX: number): 'DL' | 'LB' | 'DB' {
  if (d.p.y < 2.2) return 'DL'
  if (d.p.y < 7 && Math.abs(d.p.x - centerX) < 9) return 'LB'
  return 'DB'
}

export function assignBlocks(blockers: BlockerIn[], defenders: DefenderIn[]): Map<number, BlockAssign> {
  const out = new Map<number, BlockAssign>()
  const C = blockers.find((b) => b.id === 'C')
  const cx = C?.p.x ?? 0
  const cls = new Map(defenders.map((d) => [d.i, classify(d, cx)]))
  const DL = defenders.filter((d) => cls.get(d.i) === 'DL')
  const LB = defenders.filter((d) => cls.get(d.i) === 'LB')
  const claimed = new Set<number>()
  const claimedLB = new Set<number>()
  const psOf = (b: BlockerIn) => (b.act.dir === 'L' ? -1 : b.act.dir === 'R' ? 1 : Math.sign(b.act.path[0]?.x - b.p.x) || 1)
  const kindOf = (b: BlockerIn): BlockKind => b.act.block ?? 'drive'

  const nearest = (pool: DefenderIn[], at: Vec, filter: (d: DefenderIn) => boolean, used: Set<number>) => {
    let best: DefenderIn | undefined
    let bd = Infinity
    for (const d of pool) {
      if (used.has(d.i) || !filter(d)) continue
      const dd = Math.hypot(d.p.x - at.x, (d.p.y - at.y) * 0.7)
      if (dd < bd) { bd = dd; best = d }
    }
    return best
  }
  const backer = (at: Vec, ps: number, reach = 6) => nearest(LB, { x: at.x + ps * 1.2, y: 4 }, (d) => Math.abs(d.p.x - (at.x + ps * 1.2)) < reach, claimedLB)
  const set = (b: BlockerIn, a: Omit<BlockAssign, 'i' | 'kind' | 'ps'>) => {
    const ps = psOf(b)
    out.set(b.i, { i: b.i, kind: kindOf(b), ps, ...a })
    if (a.target >= 0) (cls.get(a.target) === 'LB' ? claimedLB : claimed).add(a.target)
    if (a.second >= 0) claimedLB.add(a.second)
  }

  // process the line from the play side to the back side so covered / uncovered is consistent
  const ordered = [...blockers].sort((a, b) => {
    const pa = psOf(a), pb = psOf(b)
    return pb * b.p.x - pa * a.p.x || OL_ORDER.indexOf(a.id) - OL_ORDER.indexOf(b.id)
  })

  // 0) a wrapping puller owns the playside backer (the man the down blocks leave for him), so the
  //    line's climb rules don't take him. The end man on the line is left for the kick-out.
  const reserved = new Map<number, DefenderIn>()
  for (const b of blockers) {
    if (kindOf(b) !== 'pull' || b.act.finish === 'kick' || b.act.finish === 'lead') continue
    const ps = psOf(b)
    const hx = b.act.path[b.act.path.length - 1]?.x ?? b.p.x
    const pt = blockers.find((x) => x.id === (ps > 0 ? 'RT' : 'LT'))?.p.x ?? cx + ps * 4.4
    const emolD = nearest(defenders, { x: pt + ps * 1.5, y: 1 }, (d) => (d.p.x - pt) * ps > -0.8 && d.p.y < 6 && (d.p.x - pt) * ps < 9, new Set())
    const d = nearest(LB, { x: hx, y: 4 }, (x) => Math.abs(x.p.x - hx) < 7 && x !== emolD, claimedLB)
    if (d) { reserved.set(b.i, d); claimedLB.add(d.i) }
  }

  // 1) combos and doubles
  for (const b of ordered) {
    const k = kindOf(b)
    if ((k !== 'combo' && k !== 'double') || out.has(b.i)) continue
    const mate = blockers.find((x) => x.id === b.act.partner)
    if (!mate) continue
    const mid = { x: (b.p.x + mate.p.x) / 2, y: 1 }
    const dl = nearest(DL, mid, (d) => Math.abs(d.p.x - mid.x) < Math.abs(b.p.x - mate.p.x) / 2 + 1.0, claimed)
    const ps = psOf(b)
    const climber = k === 'combo' ? (b.act.climb ? b : mate.act.climb ? mate : b) : null
    const lb = climber ? backer(climber.p, ps) : undefined
    const t = dl?.i ?? -1
    set(b, { target: t, second: climber === b ? lb?.i ?? -1 : -1, climbAt: climber === b ? 0.9 : undefined, partner: mate.i })
    set(mate, { target: t, second: climber === mate ? lb?.i ?? -1 : -1, climbAt: climber === mate ? 0.9 : undefined, partner: b.i })
    if (t < 0) {
      // nobody to double: both go to the second level
      const l1 = backer(b.p, ps)
      out.get(b.i)!.target = l1?.i ?? -1
      if (l1) claimedLB.add(l1.i)
      const l2 = backer(mate.p, ps)
      out.get(mate.i)!.target = l2?.i ?? -1
      if (l2) claimedLB.add(l2.i)
    }
  }

  // 1b) trap: the first down lineman past the center is left for the trapper (resolved before the
  //     down blocks so the tight end / tackle block the next man out instead)
  for (const b of ordered.filter((x) => kindOf(x) === 'trap' && !out.has(x.i))) {
    const ps = psOf(b)
    const d = nearest(DL, { x: cx + ps * 1.5, y: 1 }, (d) => (d.p.x - cx) * ps > 0.3, claimed)
    set(b, { target: d?.i ?? -1, second: -1 })
  }

  // 2) line rules
  for (const b of ordered) {
    if (out.has(b.i)) continue
    const k = kindOf(b)
    const ps = psOf(b)
    const dx = (d: DefenderIn) => (d.p.x - b.p.x) * ps
    switch (k) {
      case 'zone': {
        const covered = nearest(DL, { x: b.p.x + ps * 0.4, y: 1 }, (d) => dx(d) >= -0.7 && dx(d) <= 1.8, claimed)
        if (covered) { set(b, { target: covered.i, second: -1 }); break }
        // uncovered: help on the next playside down lineman (already claimed by the playside teammate), then climb
        const help = DL.find((d) => claimed.has(d.i) && dx(d) > 0.5 && dx(d) < 3.6)
        const lb = backer(b.p, ps)
        if (help) {
          const mate = [...out.values()].find((a) => a.target === help.i && a.kind === 'zone')
          set(b, { target: help.i, second: lb?.i ?? -1, climbAt: 0.9, partner: mate?.i })
          if (mate && mate.second < 0) mate.partner = b.i
        } else set(b, { target: lb?.i ?? -1, second: -1 })
        break
      }
      case 'reach': {
        const d = nearest(DL, { x: b.p.x + ps * 0.6, y: 1 }, (d) => dx(d) >= -1.0 && Math.abs(dx(d)) <= 2.6, claimed)
        set(b, { target: d?.i ?? backer(b.p, ps)?.i ?? -1, second: -1 })
        break
      }
      case 'down': {
        if (b.act.climb) { set(b, { target: backer(b.p, -ps * 0.6)?.i ?? -1, second: -1 }); break }
        const d = nearest(DL, { x: b.p.x - ps * 1.2, y: 1 }, (d) => dx(d) <= 0.4 && dx(d) >= -2.7, claimed)
        // nobody to down-block: climb to the backside backer (the puller wraps for the playside one)
        set(b, { target: d?.i ?? nearest(LB, { x: b.p.x - ps * 4, y: 4 }, (x) => Math.abs(x.p.x - b.p.x) < 8, claimedLB)?.i ?? backer(b.p, -ps)?.i ?? -1, second: -1 })
        break
      }
      case 'drive': {
        if (!b.isOL && Math.abs(b.p.x - cx) > 8.5) break // split receivers: stalk (below)
        if (b.act.climb) { set(b, { target: backer(b.p, ps * 0.4)?.i ?? -1, second: -1 }); break }
        const d = nearest(DL, { x: b.p.x, y: 1 }, (d) => Math.abs(d.p.x - b.p.x) <= 1.3, claimed)
        set(b, { target: d?.i ?? backer(b.p, 0, 3)?.i ?? -1, second: -1 })
        break
      }
      case 'cut': {
        const d = nearest(DL, { x: b.p.x - ps * 0.5, y: 1 }, (d) => dx(d) <= 0.8 && dx(d) >= -2.6, claimed)
        set(b, { target: d?.i ?? -1, second: -1 })
        break
      }
      case 'pass': {
        if (!b.isOL) { set(b, { target: -1, second: -1 }); break }
        const d = nearest(DL, { x: b.p.x, y: 1 }, (d) => Math.abs(d.p.x - b.p.x) <= 1.4, claimed)
        set(b, { target: d?.i ?? -1, second: -1 })
        break
      }
    }
  }

  // 3) the "skill" rules that depend on who is left: trap, kick, pulls, lead, arc, wham
  const last = (kinds: BlockKind[]) => ordered.filter((b) => !out.has(b.i) && kinds.includes(kindOf(b)))
  const endMan = (b: BlockerIn) => {
    const ps = psOf(b)
    const pt = blockers.find((x) => x.id === (ps > 0 ? 'RT' : 'LT'))?.p.x ?? cx + ps * 4.4
    // end man on the line outside the last down block, else the first defender outside the tackle
    return nearest(defenders, { x: pt + ps * 1.5, y: 1 }, (d) => (d.p.x - pt) * ps > -0.8 && d.p.y < 6 && (d.p.x - pt) * ps < 9, new Set([...claimed, ...claimedLB]))
  }
  for (const b of last(['kick'])) { const d = endMan(b); set(b, { target: d?.i ?? -1, second: -1 }) }
  for (const b of last(['pull']).filter((x) => x.act.finish === 'kick')) { const d = endMan(b); set(b, { target: d?.i ?? -1, second: -1, finish: 'kick' }) }
  const holeX = (b: BlockerIn) => b.act.path[b.act.path.length - 1]?.x ?? b.p.x
  for (const b of last(['pull', 'lead', 'wham', 'arc'])) {
    const ps = psOf(b)
    const k = kindOf(b)
    const hx = holeX(b)
    let d: DefenderIn | undefined
    if (k === 'wham') d = nearest(DL, { x: hx, y: 1 }, () => true, claimed)
    else if (k === 'arc' || (k === 'pull' && b.act.finish === 'lead')) d = nearest(defenders, { x: hx + ps * 2, y: 4 }, (x) => x.p.y > 1 && x.p.y < 10 && (x.p.x - hx) * ps > -3, new Set([...claimed, ...claimedLB]))
    // wrap: the playside backer; if every backer near the hole is spoken for, a puller takes the first
    // unblocked defender who can fill it (a box safety, a scraping backer) -- never a teammate's man
    else d = reserved.get(b.i) ?? nearest(LB, { x: hx, y: 4 }, (x) => Math.abs(x.p.x - hx) < 7, claimedLB)
      ?? (k === 'pull'
        ? nearest(defenders, { x: hx, y: 4 }, (x) => x.p.y > 1 && x.p.y < 12 && Math.abs(x.p.x - hx) < 10, new Set([...claimed, ...claimedLB]))
        // a lead back with no free backer leads on the nearest one anyway (iso: two on the Mike)
        : nearest(LB, { x: hx, y: 4 }, () => true, new Set()))
    set(b, { target: d?.i ?? -1, second: -1, finish: b.act.finish })
  }
  // 4) perimeter: receivers stalk the defender over them
  for (const b of ordered) {
    if (out.has(b.i)) continue
    const d = nearest(defenders, { x: b.p.x, y: b.p.y + 6 }, (x) => Math.abs(x.p.x - b.p.x) < 6 && x.p.y > 0.5, new Set([...claimed, ...claimedLB]))
    set(b, { target: d?.i ?? -1, second: -1 })
  }
  return out
}
