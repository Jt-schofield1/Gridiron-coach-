import { create } from 'zustand'
import { db } from '../data/db'
import type { Team } from '../data/types'
import { applyTheme, buildTeamTheme } from '../theme/teamTheme'

interface AppState {
  team: Team | null
  loaded: boolean
  load: () => Promise<void>
  setTeam: (t: Team) => Promise<void>
  previewColors: (colors: string[], mode?: 'light' | 'dark') => void
}

export const useApp = create<AppState>((set, get) => ({
  team: null,
  loaded: false,
  load: async () => {
    const team = (await db.team.toArray())[0] ?? null
    if (team) applyTheme(buildTeamTheme(team.colors, team.mode))
    set({ team, loaded: true })
  },
  setTeam: async (t) => {
    await db.team.put(t)
    applyTheme(buildTeamTheme(t.colors, t.mode))
    set({ team: t })
  },
  previewColors: (colors, mode) => applyTheme(buildTeamTheme(colors, mode ?? get().team?.mode ?? 'light')),
}))
