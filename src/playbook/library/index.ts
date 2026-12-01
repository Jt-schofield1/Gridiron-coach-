/**
 * Play library: browseable catalog of offensive plays and defensive calls. Every entry resolves to
 * an ordinary model.ts Play (plus optional rule fields) that can be cloned into the playbook,
 * edited in the 2D editor and run in the 3D sim.
 */
export { analyzeFormation, alignSpot, gapX, techX, type FormationInfo, type Hash } from './analyze'
export { LIB_FORMATIONS, formationById, mirror } from './formations'
export { OFFENSE_CATALOG, buildOffense, offenseById, RUN_CONCEPTS, PASS_CONCEPTS, FORMATION_IDS, type OffenseEntry } from './offense'
export { FRONTS, COVERAGES, PRESSURES, SCHEME_DEFAULT_CALL, buildDefense, alignDefenders, callRules, callName, allCalls } from './defense'

import type { Play } from '../model'

/** Give a library play the id / timestamps it needs to live in the playbook. */
export function cloneToPlaybook(p: Omit<Play, 'id' | 'createdAt' | 'updatedAt'>, id: string, now = Date.now()): Play {
  return { ...structuredClone(p), id, createdAt: now, updatedAt: now }
}
