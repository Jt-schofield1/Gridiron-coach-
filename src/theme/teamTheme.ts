import { converter, formatHex, parse, wcagContrast, type Oklch } from 'culori'

/**
 * Builds a full UI palette from up to three arbitrary team colors while
 * guaranteeing WCAG 2.2 AA contrast (4.5:1 for text, 3:1 for UI parts).
 *
 * Why: coaches pick any colors (yellow + white is common). Used raw, those
 * break readability. We keep each color's hue and character but move its
 * lightness in OKLCH (perceptually uniform) until it passes contrast checks.
 */

const toOklch = converter('oklch')

export type Mode = 'light' | 'dark'

export interface TeamTheme {
  mode: Mode
  vars: Record<string, string>
  /** Contrast ratios for every text pair, so tests and the UI can prove AA. */
  checks: { pair: string; ratio: number; min: number }[]
}

const AA_TEXT = 4.5
const AA_UI = 3

function hex(c: Oklch): string {
  return formatHex({ ...c, mode: 'oklch' })!
}

function clampChroma(c: Oklch, max: number): Oklch {
  return { ...c, c: Math.min(c.c ?? 0, max) }
}

/** Move lightness toward the needed direction until contrast against bg >= min. */
export function ensureContrast(color: string, bg: string, min: number): string {
  const base = toOklch(parse(color)!)!
  if (wcagContrast(color, bg) >= min) return hex(base)
  const bgL = toOklch(parse(bg)!)!.l
  const dir = bgL > 0.5 ? -1 : 1 // darken on light backgrounds, lighten on dark
  let c: Oklch = { ...base }
  for (let i = 0; i < 100; i++) {
    c = { ...c, l: Math.min(1, Math.max(0, c.l + dir * 0.01)) }
    // Reduce chroma near the extremes so colors stay in gamut.
    if (c.l < 0.2 || c.l > 0.9) c = clampChroma(c, 0.08)
    const h = hex(c)
    if (wcagContrast(h, bg) >= min) return h
  }
  return dir < 0 ? '#000000' : '#ffffff'
}

/** Pick black-ish or white-ish ink for text placed ON a filled color. */
export function inkOn(fill: string): string {
  const dark = '#0b0d12'
  const light = '#ffffff'
  return wcagContrast(dark, fill) >= wcagContrast(light, fill) ? dark : light
}

/** For fills (buttons), make sure the fill itself can hold readable ink. */
function fillWithInk(color: string): { fill: string; ink: string } {
  let fill = color
  let ink = inkOn(fill)
  if (wcagContrast(ink, fill) >= AA_TEXT) return { fill, ink }
  // Mid-tone colors: push away from the ink until it passes.
  fill = ensureContrast(fill, ink, AA_TEXT)
  ink = inkOn(fill)
  return { fill, ink }
}

function isNearNeutral(color: string): boolean {
  const c = toOklch(parse(color)!)!
  return (c.c ?? 0) < 0.03
}

export function buildTeamTheme(colors: string[], mode: Mode = 'light'): TeamTheme {
  const valid = colors.filter((c) => parse(c))
  // Prefer a chromatic color as primary: white/black/grey make poor accents.
  const sorted = [...valid].sort((a, b) => Number(isNearNeutral(a)) - Number(isNearNeutral(b)))
  const primaryRaw = sorted[0] ?? '#1f4fd1'
  const secondaryRaw = sorted[1] ?? primaryRaw
  const tertiaryRaw = sorted[2] ?? secondaryRaw

  const p = toOklch(parse(primaryRaw)!)!
  const hue = p.h ?? 250

  // Neutrals tinted with the primary hue so the whole UI feels "on brand".
  const tint = Math.min(p.c ?? 0, 0.008)
  const n = (l: number) => hex({ mode: 'oklch', l, c: tint, h: hue })
  const bg = mode === 'light' ? n(0.985) : n(0.17)
  const surface = mode === 'light' ? '#ffffff' : n(0.215)
  const surface2 = mode === 'light' ? n(0.955) : n(0.26)
  const border = mode === 'light' ? n(0.89) : n(0.33)
  const text = mode === 'light' ? n(0.2) : n(0.96)
  const muted = ensureContrast(mode === 'light' ? n(0.5) : n(0.72), surface2, AA_TEXT)

  const primary = fillWithInk(primaryRaw)
  const secondary = fillWithInk(secondaryRaw)
  const tertiary = fillWithInk(tertiaryRaw)

  const primaryText = ensureContrast(primaryRaw, surface, AA_TEXT)
  const secondaryText = ensureContrast(secondaryRaw, surface, AA_TEXT)
  const primaryUi = ensureContrast(primaryRaw, bg, AA_UI) // focus rings, borders
  const pSoft = hex({ mode: 'oklch', l: mode === 'light' ? 0.95 : 0.28, c: Math.min(p.c ?? 0, 0.05), h: hue })
  const primarySoftText = ensureContrast(primaryRaw, pSoft, AA_TEXT)

  const vars: Record<string, string> = {
    '--bg': bg,
    '--surface': surface,
    '--surface-2': surface2,
    '--border': border,
    '--text': text,
    '--muted': muted,
    '--primary': primary.fill,
    '--on-primary': primary.ink,
    '--primary-text': primaryText,
    '--primary-ui': primaryUi,
    '--primary-soft': pSoft,
    '--on-primary-soft': primarySoftText,
    '--secondary': secondary.fill,
    '--on-secondary': secondary.ink,
    '--secondary-text': secondaryText,
    '--tertiary': tertiary.fill,
    '--on-tertiary': tertiary.ink,
    '--raw-1': primaryRaw,
    '--raw-2': secondaryRaw,
    '--raw-3': tertiaryRaw,
  }

  const checks = [
    { pair: 'text/bg', ratio: wcagContrast(text, bg), min: AA_TEXT },
    { pair: 'text/surface', ratio: wcagContrast(text, surface), min: AA_TEXT },
    { pair: 'muted/surface-2', ratio: wcagContrast(muted, surface2), min: AA_TEXT },
    { pair: 'on-primary/primary', ratio: wcagContrast(primary.ink, primary.fill), min: AA_TEXT },
    { pair: 'on-secondary/secondary', ratio: wcagContrast(secondary.ink, secondary.fill), min: AA_TEXT },
    { pair: 'on-tertiary/tertiary', ratio: wcagContrast(tertiary.ink, tertiary.fill), min: AA_TEXT },
    { pair: 'primary-text/surface', ratio: wcagContrast(primaryText, surface), min: AA_TEXT },
    { pair: 'secondary-text/surface', ratio: wcagContrast(secondaryText, surface), min: AA_TEXT },
    { pair: 'on-primary-soft/primary-soft', ratio: wcagContrast(primarySoftText, pSoft), min: AA_TEXT },
    { pair: 'primary-ui/bg', ratio: wcagContrast(primaryUi, bg), min: AA_UI },
  ]
  return { mode, vars, checks }
}

export function applyTheme(theme: TeamTheme, el: HTMLElement = document.documentElement) {
  for (const [k, v] of Object.entries(theme.vars)) el.style.setProperty(k, v)
  el.dataset.mode = theme.mode
  el.style.colorScheme = theme.mode
}
