import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router'
import { motion, useReducedMotion } from 'motion/react'
import { Box, ClipboardList, Cloud, CloudOff, Film, Home, LayoutGrid, RefreshCw, Settings, ShieldCheck, Users, type LucideIcon } from 'lucide-react'
import { useApp } from './store'
import { SlantPill } from '../ui/kit'
import { useDocumentTitle } from './useDocumentTitle'
import { canRead, ROLE_LABEL, type Kind } from '../sync/roles'
import { statusLabel, useCloud, type SyncStatus } from '../sync/state'
import { useRole } from '../sync/useRole'

/** `needs`: hidden for roles that can't read that kind (players don't see the roster or film). */
type Item = { to: string; label: string; short: string; icon: LucideIcon; needs?: Kind }
const NAV: Item[] = [
  { to: '/', label: 'Home', short: 'Home', icon: Home },
  { to: '/playbook', label: 'Playbook', short: 'Playbook', icon: LayoutGrid },
  { to: '/sim', label: '3D Sim', short: '3D Sim', icon: Box },
  { to: '/film', label: 'Film', short: 'Film', icon: Film, needs: 'clip' },
  { to: '/roster', label: 'Roster', short: 'Roster', icon: Users, needs: 'player' },
  { to: '/depth', label: 'Depth chart', short: 'Depth', icon: ClipboardList },
  { to: '/staff', label: 'Staff', short: 'Staff', icon: ShieldCheck },
]
const SETTINGS: Item = { to: '/settings', label: 'Settings', short: 'Settings', icon: Settings }

/** Title for routes whose pages don't set their own (see useDocumentTitle). */
const titleFor = (path: string) => (path === '/' ? null : [...NAV, SETTINGS].find((n) => n.to !== '/' && path.startsWith(n.to))?.label ?? null)

const STATUS_ICON: Record<SyncStatus, LucideIcon> = { local: CloudOff, paused: CloudOff, offline: CloudOff, syncing: RefreshCw, synced: Cloud, error: CloudOff }

/** Quiet sync status: one line, links to Staff. Never blocks anything. */
function SyncStatusLine() {
  const { configured, status, link } = useCloud()
  const Icon = STATUS_ICON[status]
  if (!link) {
    return configured
      // a full page load on purpose: see goDoc in src/accounts/ui.tsx
      ? <a href="/signin?next=/staff" aria-label="Sign in to sync" title="Sign in to sync" className="-ml-1 flex min-h-11 min-w-11 items-center justify-center gap-2 px-1 text-sm font-semibold text-primary-text hover:underline lg:justify-start" data-testid="sync-entry"><Cloud size={18} /><span className="hidden lg:inline">Sign in to sync</span></a>
      : null
  }
  return (
    <Link to="/staff" title={statusLabel(status)} className="-ml-1 flex min-h-11 min-w-11 items-center justify-center gap-2 px-1 text-sm text-muted hover:text-ink lg:justify-start" data-testid="sync-status" aria-live="polite">
      <Icon size={18} className={status === 'syncing' ? 'motion-safe:animate-spin' : status === 'synced' ? 'text-primary-text' : ''} />
      {/* the 76px iPad rail shows the icon; the label stays in the accessibility tree there */}
      <span className="sr-only lg:not-sr-only">{statusLabel(status)}</span>
    </Link>
  )
}

/** Sleeve stripes in the team's colors: the sidebar's left edge. */
const Stripes = () => (
  <div aria-hidden className="absolute inset-y-0 left-0 flex w-3">
    <span className="w-1.5 bg-primary" /><span className="w-0.5 bg-surface" /><span className="w-1 bg-secondary" />
  </div>
)

/** Focus ring in ink, offset off the slab, so it reads beside the team-color fill in light and dark (see .nav-ring). */
const ring = 'nav-ring'

function RouteTitle() {
  useDocumentTitle(titleFor(useLocation().pathname))
  return null
}

const EASE = [0.7, 0, 0.2, 1] as const

/**
 * The one route transition: a broadcast stinger. A team-color slab sweeps across the content column
 * and the new screen is revealed behind its slanted edge, the same cut the onboarding steps use.
 * The first screen after a load (or after onboarding's own wipe) appears without it.
 * Reduced motion: a 120ms crossfade. Each new section starts scrolled to the top.
 */
function Stage({ section, children }: { section: string; children: ReactNode }) {
  const reduce = useReducedMotion()
  const main = useRef<HTMLElement>(null)
  const [start] = useState(section)
  const [play, setPlay] = useState(false)
  if (!play && section !== start) setPlay(true) // from the first move on, every change plays (derived-state pattern)
  useEffect(() => { main.current?.scrollTo({ top: 0 }) }, [section])
  return (
    <div className="relative h-full min-w-0 flex-1">
      <main ref={main} className="h-full overflow-y-auto pb-24 md:pb-0">
        <motion.div key={section} className="h-full"
          initial={!play ? false : reduce ? { opacity: 0 } : { clipPath: 'polygon(0 0, 0 0, -14% 100%, -14% 100%)' }}
          animate={reduce ? { opacity: 1, transition: { duration: 0.12 } } : { clipPath: 'polygon(0 0, 114% 0, 100% 100%, -14% 100%)', transitionEnd: { clipPath: 'none' } }}
          transition={{ duration: 0.5, ease: EASE }}>
          {children}
        </motion.div>
      </main>
      {play && !reduce && (
        <div key={section} aria-hidden className="pointer-events-none absolute inset-0 z-30 overflow-hidden">
          <motion.div className="absolute inset-y-0 left-0 w-full" initial={{ x: '-100%' }} animate={{ x: '12%' }} transition={{ duration: 0.5, ease: EASE }}>
            <span className="absolute inset-y-[-10%] -right-6 w-7 -skew-x-12 bg-primary" />
            <span className="absolute inset-y-[-10%] right-2.5 w-1.5 -skew-x-12 bg-secondary" />
          </motion.div>
        </div>
      )}
    </div>
  )
}

/** One nav entry: a 76px rail tile (icon over a short label) below lg, a full row from lg up. */
function SideLink({ item, on }: { item: Item; on: boolean }) {
  const { to, label, short, icon: Icon } = item
  return (
    <NavLink to={to} end={to === '/'} className={`relative flex min-h-14 flex-col items-center justify-center gap-1 px-1 text-[11px] leading-none font-semibold lg:min-h-11 lg:flex-row lg:justify-start lg:gap-3 lg:px-3 lg:text-base ${on ? 'text-on-primary' : 'text-ink hover:text-primary-text'} ${ring}`}>
      {on && <SlantPill layoutId="nav-slab" />}
      <Icon size={20} className="relative shrink-0" strokeWidth={2.2} />
      <span className="relative lg:hidden">{short}</span>
      <span className="relative hidden lg:inline">{label}</span>
    </NavLink>
  )
}

export default function Shell() {
  const team = useApp((s) => s.team)!
  const { role, linked } = useRole()
  const nav = NAV.filter((n) => !n.needs || canRead(role, n.needs))
  const loc = useLocation()
  // The section is the first path segment: moving between screens plays the stinger, ?play= and the like don't.
  const section = '/' + (loc.pathname.split('/')[1] ?? '')
  const active = (to: string) => (to === '/' ? loc.pathname === '/' : loc.pathname.startsWith(to))
  // "Jefferson Middle School" -> JM, "Lincoln High School" -> LH, "St. Mary's Academy" -> SM.
  const initials = team.school.trim().split(/\s+/).filter((w) => !/^(school|academy|the|of)$/i.test(w)).map((w) => w.replace(/[^\p{L}\p{N}]/gu, '')[0] ?? '').join('').slice(0, 2).toUpperCase() || 'GC'
  return (
    <div className="flex h-full">
      <RouteTitle />
      {/* md to lg (iPad portrait): 76px rail. lg up: full sidebar. Below md: bottom tab bar. */}
      <nav className="relative hidden w-[76px] shrink-0 flex-col border-r border-line bg-surface py-4 pr-1 pl-3.5 md:flex lg:w-64 lg:py-6 lg:pr-4 lg:pl-7" aria-label="Main">
        <Stripes />
        <div className="mb-6 lg:mb-8">
          <div aria-hidden className="mx-auto grid h-11 w-12 -skew-x-12 place-items-center bg-ink text-bg lg:hidden">
            <span className="skew-x-12 font-display text-2xl">{initials}</span>
          </div>
          <div className="hidden lg:block">
            <div className="font-display text-3xl leading-[.9] text-balance">{team.school}</div>
            <div className="mt-1 font-semibold text-primary-text">{team.mascot || 'Football'}</div>
          </div>
        </div>
        <div className="grid gap-1.5 lg:gap-1">
          {nav.map((n) => <SideLink key={n.to} item={n} on={active(n.to)} />)}
        </div>
        <div className="mt-auto grid gap-3">
          <div>
            <div className="hidden text-sm text-muted lg:block">{role === 'player' ? team.coachName : `Coach ${team.coachName.split(' ').slice(-1)[0]}`}{linked && role !== 'head' ? `, ${ROLE_LABEL[role].toLowerCase()}` : ''}</div>
            <SyncStatusLine />
          </div>
          <SideLink item={SETTINGS} on={active(SETTINGS.to)} />
        </div>
      </nav>
      <Stage section={section}><Outlet /></Stage>
      <nav className="fixed inset-x-0 bottom-0 z-20 flex justify-around border-t-4 border-primary bg-surface px-1 pt-1 pb-[max(env(safe-area-inset-bottom),6px)] md:hidden" aria-label="Main">
        {[...nav, SETTINGS].map(({ to, short, icon: Icon }) => (
          <NavLink key={to} to={to} end={to === '/'} className={`relative flex min-h-12 min-w-11 flex-1 flex-col items-center justify-center gap-0.5 px-0.5 text-[11px] font-semibold ${active(to) ? 'text-on-primary' : 'text-muted'} ${ring}`}>
            {active(to) && <SlantPill layoutId="tab-slab" />}
            <Icon size={20} className="relative" />
            <span className="relative">{short}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
