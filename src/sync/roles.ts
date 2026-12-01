/**
 * Who can change what. One pure matrix used by the UI (to hide or disable edit controls)
 * and mirrored line for line in firestore.rules (which is what actually enforces it).
 * If you change a line here, change the same line in firestore.rules and in roles.test.ts.
 */
import type { Side, StaffRole } from '../data/types'

export type Role = StaffRole
export const ROLES: Role[] = ['head', 'oc', 'dc', 'stc', 'position', 'assistant', 'player']

/** Every synced document has a kind. Films themselves never leave the device; their tagged plays sync as 'clip'. */
export type Kind = 'team' | 'staff' | 'player' | 'play' | 'depth' | 'clip' | 'film' | 'practice'
export const KINDS: Kind[] = ['team', 'staff', 'player', 'play', 'depth', 'clip', 'film', 'practice']

export const ROLE_LABEL: Record<Role, string> = {
  head: 'Head coach', oc: 'Offensive coordinator', dc: 'Defensive coordinator', stc: 'Special teams coordinator',
  position: 'Position coach', assistant: 'Assistant / manager', player: 'Player',
}

/** The side of the ball a coordinator owns. */
export const ROLE_SIDE: Partial<Record<Role, Side>> = { oc: 'O', dc: 'D', stc: 'ST' }
export const SIDE_LABEL: Record<Side, string> = { O: 'Offense', D: 'Defense', ST: 'Special teams' }

const COORD_KINDS: Kind[] = ['play', 'depth', 'clip', 'film', 'practice']
const POSITION_KINDS: Kind[] = ['clip', 'film', 'player']
const ASSISTANT_KINDS: Kind[] = ['player', 'film', 'clip']
/** Players see the playbook and depth chart (plus team colors so the app looks like their team). */
export const PLAYER_READ_KINDS: Kind[] = ['team', 'play', 'depth']

/**
 * Can this role create or change a document of this kind on this side of the ball?
 * `side` is null for documents that are not tied to a side (roster, clips...).
 */
export function canWrite(role: Role | null | undefined, kind: Kind, side: Side | null = null): boolean {
  switch (role) {
    case 'head': return true
    case 'oc': case 'dc': case 'stc':
      return COORD_KINDS.includes(kind) && (side === null || side === ROLE_SIDE[role])
    case 'position': return POSITION_KINDS.includes(kind)
    case 'assistant': return ASSISTANT_KINDS.includes(kind)
    default: return false
  }
}

export function canRead(role: Role | null | undefined, kind: Kind): boolean {
  if (!role) return false
  return role === 'player' ? PLAYER_READ_KINDS.includes(kind) : true
}

/** Sides of the ball this role can draw plays / set depth for. */
export function writableSides(role: Role | null | undefined, kind: 'play' | 'depth'): Side[] {
  return (['O', 'D', 'ST'] as Side[]).filter((s) => canWrite(role, kind, s))
}

/** Only the head coach manages staff, invites and team settings. */
export const canManageStaff = (role: Role | null | undefined) => role === 'head'
