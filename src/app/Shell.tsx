import { motion } from 'motion/react'
import { NavLink, Outlet, useLocation } from 'react-router'
import { Box, ClipboardList, Film, Home, LayoutGrid, Users } from 'lucide-react'
import { useApp } from './store'
import { spring } from '../ui/kit'

const NAV = [
  { to: '/', label: 'Home', icon: Home },
  { to: '/playbook', label: 'Playbook', icon: LayoutGrid },
  { to: '/sim', label: '3D Sim', icon: Box },
  { to: '/film', label: 'Film', icon: Film },
  { to: '/roster', label: 'Roster', icon: Users },
  { to: '/depth', label: 'Depth', icon: ClipboardList },
]

export default function Shell() {
  const team = useApp((s) => s.team)!
  const loc = useLocation()
  const active = (to: string) => (to === '/' ? loc.pathname === '/' : loc.pathname.startsWith(to))
  return (
    <div className="flex h-full">
      <nav className="hidden w-60 shrink-0 flex-col border-r border-line bg-surface p-3 md:flex" aria-label="Main">
        <div className="mb-4 flex items-center gap-3 rounded-2xl bg-primary p-3 text-on-primary">
          <div className="grid size-10 place-items-center rounded-xl bg-secondary font-display text-xl font-bold text-on-secondary">{(team.mascot || team.school)[0]}</div>
          <div className="min-w-0"><div className="truncate font-display text-lg leading-tight font-bold">{team.school}</div><div className="truncate text-xs opacity-90">{team.mascot} Football</div></div>
        </div>
        {NAV.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} className="relative flex min-h-11 items-center gap-3 rounded-xl px-3 font-semibold">
            {active(to) && <motion.span layoutId="nav-pill" transition={spring} className="absolute inset-0 rounded-xl bg-primary-soft" />}
            <Icon size={20} className={`relative ${active(to) ? 'text-on-primary-soft' : 'text-muted'}`} />
            <span className={`relative ${active(to) ? 'text-on-primary-soft' : ''}`}>{label}</span>
          </NavLink>
        ))}
      </nav>
      <main className="min-w-0 flex-1 overflow-y-auto pb-24 md:pb-0"><Outlet /></main>
      <nav className="fixed inset-x-0 bottom-0 z-20 flex justify-around border-t border-line bg-surface/95 px-1 pt-1 pb-[max(env(safe-area-inset-bottom),6px)] backdrop-blur md:hidden" aria-label="Main">
        {NAV.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} className="relative flex min-h-12 min-w-12 flex-col items-center justify-center gap-0.5 rounded-xl px-2 text-xs font-semibold">
            {active(to) && <motion.span layoutId="tab-pill" transition={spring} className="absolute inset-0 rounded-xl bg-primary-soft" />}
            <Icon size={20} className={`relative ${active(to) ? 'text-on-primary-soft' : 'text-muted'}`} />
            <span className={`relative ${active(to) ? 'text-on-primary-soft' : 'text-muted'}`}>{label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
