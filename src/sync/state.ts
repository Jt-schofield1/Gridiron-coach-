/** Cloud/sync state for the UI. No Firebase imports here, so the shell can read it for free. */
import { create } from 'zustand'
import type { Side } from '../data/types'
import { cloud } from './firebase'
import type { Role } from './roles'

export type SyncStatus = 'local' | 'paused' | 'offline' | 'syncing' | 'synced' | 'error'

export interface CloudUser { uid: string; email: string | null; name: string | null }

/** This device's connection to a cloud team. Stored in db.meta so it survives restarts and works offline. */
export interface Link { teamId: string; uid: string; role: Role; side?: Side | null; name: string }

interface CloudState {
  configured: boolean
  /** Firebase has told us whether someone is signed in */
  authReady: boolean
  user: CloudUser | null
  link: Link | null
  status: SyncStatus
  message: string | null
}

export const useCloud = create<CloudState>(() => ({
  configured: !!cloud,
  authReady: !cloud,
  user: null,
  link: null,
  status: 'local',
  message: null,
}))

/** Short, quiet label for the shell. */
export function statusLabel(s: SyncStatus): string {
  return {
    local: 'Saved on this device',
    paused: 'Signed out. Saving on this device',
    offline: 'Offline. Saving on this device',
    syncing: 'Syncing',
    synced: 'Synced',
    error: 'Sync problem',
  }[s]
}
