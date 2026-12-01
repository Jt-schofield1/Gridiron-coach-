/**
 * The cheap half of the theme engine: writing already-computed CSS variables to the page.
 * Kept free of culori so the app shell can paint a returning coach's colors without
 * downloading the color math (src/theme/teamTheme.ts), which only loads when colors change.
 */

export type Mode = 'light' | 'dark'

/** Bump when buildTeamTheme's output changes, so cached vars on the team record get recomputed. */
export const THEME_VERSION = 1

export const themeKey = (colors: string[], mode: Mode) => `${THEME_VERSION}|${mode}|${colors.join(',').toLowerCase()}`

export function applyTheme(theme: { mode: Mode; vars: Record<string, string> }, el: HTMLElement = document.documentElement) {
  for (const [k, v] of Object.entries(theme.vars)) el.style.setProperty(k, v)
  el.dataset.mode = theme.mode
  el.style.colorScheme = theme.mode
}
