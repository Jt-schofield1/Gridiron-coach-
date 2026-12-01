import type { Side } from '../data/types'
import { canManageStaff, canWrite, ROLE_SIDE, type Kind, type Role } from './roles'
import { useCloud } from './state'

/**
 * This device's role. With no cloud link the device owner is the head coach of their own copy.
 * UI uses it to hide or disable what the role can't change; firestore.rules enforces the same matrix.
 */
export function useRole() {
  const link = useCloud((s) => s.link)
  const role: Role = link?.role ?? 'head'
  return {
    role,
    side: (link?.side ?? ROLE_SIDE[role] ?? null) as Side | null,
    linked: !!link,
    can: (kind: Kind, side: Side | null = null) => canWrite(role, kind, side),
    manageStaff: canManageStaff(role),
  }
}
