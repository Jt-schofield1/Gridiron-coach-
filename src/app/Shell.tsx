import { motion } from 'motion/react'
import { Link, NavLink, Outlet, useLocation } from 'react-router'
import { Box, ClipboardList, Cloud, CloudOff, Film, Home, LayoutGrid, RefreshCw, ShieldCheck, Users, type LucideIcon } from 'lucide-react'
import { useApp } from './store'
import { spring } from '../ui/kit'
import { canRead, ROLE_LABEL, type Kind } from '../sync/roles'
import { statusLabel, useCloud, type SyncStatus } from '../sync/state'
import { useRole } from '../sync/useRole'

/** `needs`: hidden for roles that can't read that kind (players don't see the roster or film). */
const NAV: { to: string; label: string; icon: LucideIcon; needs?: Kind }[] = [
  { to: '/', label: 'Home', icon: Home },
  { to: '/playbook', label: 'Playbook', icon: LayoutGrid },
  { to: '/sim', label: '3D Sim', icon: Box },
  { to: '/film', label: 'Film', icon: Film, needs: 'clip' },
  { to: '/roster', label: 'Roster', icon: Users, needs: 'player' },
  { to: '/depth', label: 'Depth chart', icon: ClipboardList },
  { to: '/staff', label: 'Staff', icon: ShieldCheck },
]

const STATUS_ICON: Record<SyncStatus, LucideIcon> = { local: CloudOff, paused: CloudOff, offline: CloudOff, syncing: RefreshCw, synced: Cloud, error: CloudOff }

/** Quiet sync status: one line, links to Staff. Never blocks anything. */
function SyncStatusLine() {
  const { configured, status, link } = useCloud()
  const Icon = STATUS_ICON[status]
  if (!link) {
    return configured
      // a full page load on purpose: see goDoc in src/accounts/ui.tsx
      ? <a href="/signin?next=/staff" className="-ml-1 flex min-h-11 items-center gap-2 px-1 text-sm font-semibold text-primary-text hover:underline" data-testid="sync-entry"><Cloud size={16} />Sign in to sync</a>
      : null
  }
  return (
    <Link to="/staff" className="-ml-1 flex min-h-11 items-center gap-2 px-1 text-sm text-muted hover:text-ink" data-testid="sync-status" aria-live="polite">
      <Icon size={16} className={status === 'syncing' ? 'motion-safe:animate-spin' : status === 'synced' ? 'text-primary-text' : ''} />
      {statusLabel(status)}
    </Link>
  )
}

/** Sleeve stripes in the team's colors: the sidebar's left edge. */
const Stripes = () => (
  <div aria-hidden className="absolute inset-y-0 left-0 flex w-3">
    <span className="w-1.5 bg-primary" /><span className="w-0.5 bg-surface" /><span className="w-1 bg-secondary" />
  </div>
)

export default function Shell() {
  const team = useApp((s) => s.team)!
  const { role, linked } = useRole()
  const nav = NAV.filter((n) => !n.needs || canRead(role, n.needs))
  const loc = useLocation()
  const active = (to: string) => (to === '/' ? loc.pathname === '/' : loc.pathname.startsWith(to))
  return (
    <div className="flex h-full">
      <nav className="relative hidden w-64 shrink-0 flex-col border-r border-line bg-surface py-6 pr-4 pl-7 md:flex" aria-label="Main">
        <Stripes />
        <div className="mb-8">
          <div className="font-display text-3xl leading-[.9] text-balance">{team.school}</div>
          <div className="mt-1 font-semibold text-primary-text">{team.mascot || 'Football'}</div>
        </div>
        <div className="grid gap-1">
          {nav.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} className={`relative flex min-h-11 items-center gap-3 px-3 font-semibold transition-colors ${active(to) ? 'text-on-primary' : 'text-ink hover:text-primary-text'}`}>
              {active(to) && <motion.span layoutId="nav-slab" transition={spring} className="absolute inset-0 -skew-x-12 bg-primary" />}
              <Icon size={19} className="relative" strokeWidth={2.2} />
              <span className="relative">{label}</span>
            </NavLink>
          ))}
        </div>
        <div className="mt-auto">
          <div className="text-sm text-muted">{role === 'player' ? team.coachName : `Coach ${team.coachName.split(' ').slice(-1)[0]}`}{linked && role !== 'head' ? `, ${ROLE_LABEL[role].toLowerCase()}` : ''}</div>
          <SyncStatusLine />
        </div>
      </nav>
      <main className="h-full min-w-0 flex-1 overflow-y-auto pb-24 md:pb-0"><Outlet /></main>
      <nav className="fixed inset-x-0 bottom-0 z-20 flex justify-around border-t-4 border-primary bg-surface px-1 pt-1 pb-[max(env(safe-area-inset-bottom),6px)] md:hidden" aria-label="Main">
        {nav.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} className={`relative flex min-h-12 min-w-12 flex-col items-center justify-center gap-0.5 px-2 text-xs font-semibold ${active(to) ? 'text-on-primary' : 'text-muted'}`}>
            {active(to) && <motion.span layoutId="tab-slab" transition={spring} className="absolute inset-0 -skew-x-12 bg-primary" />}
            <Icon size={20} className="relative" />
            <span className="relative">{label.split(' ')[0]}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
