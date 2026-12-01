import { create } from 'zustand'
import { db } from '../data/db'
import type { Team } from '../data/types'
import { applyTheme, themeKey, type Mode } from '../theme/applyTheme'

interface AppState {
  team: Team | null
  loaded: boolean
  load: () => Promise<void>
  /** Saves the team and repaints the app in its colors. */
  setTeam: (t: Team) => Promise<void>
  /** Repaint without saving (onboarding previews colors while the coach picks). */
  previewColors: (colors: string[], mode?: Mode) => void
  /** Forget the team in memory (after local data was wiped). */
  clear: () => void
}

// The color math (culori) loads only when colors actually change; startup uses the cached vars.
const engine = () => import('../theme/teamTheme')

/** Returns the team with fresh cached theme vars, computing them only if colors or mode changed. */
async function withTheme(t: Team): Promise<Team & { theme: NonNullable<Team['theme']> }> {
  const key = themeKey(t.colors, t.mode)
  if (t.theme?.key === key) return t as Team & { theme: NonNullable<Team['theme']> }
  const { buildTeamTheme } = await engine()
  return { ...t, theme: { key, vars: buildTeamTheme(t.colors, t.mode).vars } }
}

let previewSeq = 0

export const useApp = create<AppState>((set, get) => ({
  team: null,
  loaded: false,
  load: async () => {
    let team = (await db.team.toArray())[0] ?? null
    if (team) {
      const themed = await withTheme(team)
      applyTheme({ mode: themed.mode, vars: themed.theme.vars })
      if (themed !== team) { await db.team.put(themed); team = themed }
    }
    set({ team, loaded: true })
  },
  setTeam: async (t) => {
    previewSeq++ // a preview still loading must not repaint over the saved colors
    const themed = await withTheme(t)
    applyTheme({ mode: themed.mode, vars: themed.theme.vars })
    set({ team: themed })
    await db.team.put(themed)
  },
  previewColors: (colors, mode) => {
    const seq = ++previewSeq
    const m = mode ?? get().team?.mode ?? 'light'
    void engine().then(({ buildTeamTheme }) => { if (seq === previewSeq) applyTheme(buildTeamTheme(colors, m)) })
  },
  clear: () => set({ team: null }),
}))
