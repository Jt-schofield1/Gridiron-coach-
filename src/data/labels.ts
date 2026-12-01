import type { Level, StaffRole } from './types'

export const LEVELS: { id: Level; label: string }[] = [
  { id: 'middle', label: 'Middle school' }, { id: 'freshman', label: 'Freshman' }, { id: 'jv', label: 'JV' }, { id: 'varsity', label: 'Varsity' },
]

export const ROLES: { id: StaffRole; label: string }[] = [
  { id: 'head', label: 'Head coach' }, { id: 'oc', label: 'Offensive coordinator' }, { id: 'dc', label: 'Defensive coordinator' },
  { id: 'stc', label: 'Special teams coordinator' }, { id: 'position', label: 'Position coach' }, { id: 'assistant', label: 'Assistant / manager' },
]

/** "Riverside High School" + "Hawks" reads as "Riverside Hawks": how a program is named out loud. */
export function teamName(t: { school: string; mascot: string }): string {
  const school = t.school.trim()
  const mascot = t.mascot.trim()
  if (!mascot) return school
  const short = school.replace(/\s+(high school|middle school|junior high( school)?|high|school|academy|hs|ms)$/i, '').trim()
  return `${short || school} ${mascot}`
}

/** "A, B and C", or "A, B, C and 4 more" past three. */
export function nameList(names: string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  if (names.length <= 3) return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  return `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`
}
