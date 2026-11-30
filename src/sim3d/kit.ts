/**
 * Uniform / field colours for the 3D sim, derived from the live theme CSS variables
 * (--raw-1 primary, --raw-2 secondary, --raw-3 tertiary) so the stadium always wears
 * the coach's team colours. Nothing team-specific is hard-coded here: the opponent wears
 * a neutral (white or charcoal) kit picked for contrast against ours.
 */
import { Color } from 'three'

export interface Kit {
  jersey: Color
  numbers: Color
  helmet: Color
  stripe: Color
  facemask: Color
  pants: Color
  socks: Color
}

export interface TeamColors {
  raw1: Color
  raw2: Color
  raw3: Color
  /** our team (the side of the play being simulated) */
  home: Kit
  /** the opponent */
  away: Kit
}

const lum = (c: Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b

function cssColor(name: string, fallback: string): Color {
  let v = ''
  if (typeof window !== 'undefined') v = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  try {
    return new Color().setStyle(v || fallback)
  } catch {
    return new Color().setStyle(fallback)
  }
}

const NEUTRAL_LIGHT = new Color(0.93, 0.93, 0.92)
const NEUTRAL_DARK = new Color(0.07, 0.075, 0.09)
const SILVER = new Color(0.62, 0.64, 0.68)

/** Pick white or near-black, whichever reads better on `bg`. */
export function contrastOn(bg: Color): Color {
  return lum(bg) > 0.2 ? NEUTRAL_DARK.clone() : NEUTRAL_LIGHT.clone()
}

export function readTeamColors(): TeamColors {
  // fallbacks are only used outside the app shell (e.g. tests); the app always defines these vars
  const raw1 = cssColor('--raw-1', '#1f4fd1')
  const raw2 = cssColor('--raw-2', '#c8102e')
  const raw3 = cssColor('--raw-3', '#444444')
  const home: Kit = {
    jersey: raw1.clone(),
    numbers: contrastOn(raw1),
    helmet: raw1.clone().lerp(NEUTRAL_DARK, 0.1),
    stripe: raw2.clone(),
    facemask: lum(raw2) > 0.05 ? raw2.clone().lerp(NEUTRAL_LIGHT, 0.15) : SILVER.clone(),
    pants: lum(raw2) > 0.5 ? raw2.clone() : NEUTRAL_LIGHT.clone().lerp(raw2, 0.12),
    socks: raw1.clone(),
  }
  const homeIsLight = lum(raw1) > 0.55
  const awayJersey = homeIsLight ? NEUTRAL_DARK.clone().lerp(raw3, 0.3) : NEUTRAL_LIGHT.clone()
  const awayTrim = homeIsLight ? NEUTRAL_LIGHT.clone() : raw3.clone().lerp(NEUTRAL_DARK, 0.35)
  const away: Kit = {
    jersey: awayJersey,
    numbers: awayTrim.clone(),
    helmet: homeIsLight ? awayTrim.clone() : SILVER.clone().lerp(raw3, 0.25),
    stripe: homeIsLight ? NEUTRAL_DARK.clone() : awayTrim.clone(),
    facemask: homeIsLight ? NEUTRAL_DARK.clone() : NEUTRAL_LIGHT.clone().multiplyScalar(0.85),
    pants: homeIsLight ? awayTrim.clone() : SILVER.clone().lerp(NEUTRAL_LIGHT, 0.4),
    socks: awayTrim.clone(),
  }
  return { raw1, raw2, raw3, home, away }
}

/** CSS hex for a Color (for canvas drawing). */
export const hex = (c: Color) => '#' + c.getHexString()
