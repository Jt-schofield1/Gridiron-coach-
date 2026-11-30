import { useLiveQuery } from 'dexie-react-hooks'
import { motion } from 'motion/react'
import { Link } from 'react-router'
import { AlertTriangle, Box, ClipboardList, Film, LayoutGrid, Users } from 'lucide-react'
import { db } from '../data/db'
import { useApp } from '../app/store'
import { Card, spring } from '../ui/kit'

const TILES = [
  { goal: 'Save time on film', to: '/film', title: 'Film room', body: 'Drop in game film. AI cuts it into plays and drafts the tags.', icon: Film },
  { goal: 'Install plays faster', to: '/playbook', title: 'Playbook', body: 'Draw a play once; get diagrams, wristbands and 3D.', icon: LayoutGrid },
  { goal: 'Teach players visually', to: '/sim', title: '3D Sim', body: 'Run any play in 3D from any player’s eyes.', icon: Box },
  { goal: 'Organize the depth chart', to: '/depth', title: 'Depth chart', body: 'Drag to reorder. Conflicts and injuries flagged.', icon: ClipboardList },
  { goal: 'Run the feeder program', to: '/roster', title: 'Roster', body: 'Every level, one program.', icon: Users },
]

function greeting() {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

export default function Home() {
  const team = useApp((s) => s.team)!
  const players = useLiveQuery(() => db.players.toArray(), []) ?? []
  const plays = useLiveQuery(() => db.plays.count(), []) ?? 0
  const staff = useLiveQuery(() => db.staff.count(), []) ?? 0
  const hurt = players.filter((p) => p.status !== 'active')
  const tiles = [...TILES].sort((a, b) => Number(team.goals.includes(b.goal)) - Number(team.goals.includes(a.goal)))
  const last = team.coachName.split(' ').slice(-1)[0]

  return (
    <div className="mx-auto max-w-6xl p-5 md:p-8">
      <motion.header initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={spring}
        className="relative overflow-hidden rounded-3xl bg-primary p-6 text-on-primary md:p-8">
        <div aria-hidden className="absolute -top-10 -right-10 size-56 rounded-full bg-secondary opacity-25 blur-2xl" />
        <p className="relative text-sm font-semibold opacity-90">{team.school} {team.mascot}</p>
        <h1 className="relative font-display text-4xl font-bold md:text-5xl">{greeting()}, Coach {last}.</h1>
        <div className="relative mt-5 flex flex-wrap gap-3">
          {[['Players', players.length], ['Plays', plays], ['Coaches', staff]].map(([k, v]) => (
            <div key={k} className="rounded-2xl bg-on-primary/10 px-4 py-2 ring-1 ring-on-primary/20"><span className="font-display text-2xl font-bold">{v}</span> <span className="text-sm">{k}</span></div>
          ))}
        </div>
      </motion.header>

      {hurt.length > 0 && (
        <Card className="mt-5 flex items-center gap-3">
          <AlertTriangle className="text-secondary-text" />
          <p className="flex-1"><b>{hurt.length}</b> player{hurt.length > 1 ? 's are' : ' is'} not fully available: {hurt.slice(0, 3).map((p) => `${p.first} ${p.last}`).join(', ')}</p>
          <Link to="/depth" className="font-semibold text-primary-text">Check depth chart</Link>
        </Card>
      )}

      <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {tiles.map((t, i) => (
          <motion.div key={t.to} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.04 * i }}>
            <Link to={t.to} className="group block h-full">
              <Card className="h-full transition-transform group-hover:-translate-y-0.5 group-active:scale-[.98]">
                <div className="mb-3 grid size-11 place-items-center rounded-xl bg-primary-soft text-on-primary-soft"><t.icon size={22} /></div>
                <h2 className="font-display text-2xl font-bold">{t.title}</h2>
                <p className="text-muted">{t.body}</p>
                {team.goals.includes(t.goal) && <p className="mt-3 inline-block rounded-full bg-primary-soft px-2.5 py-0.5 text-xs font-semibold text-on-primary-soft">Your priority</p>}
              </Card>
            </Link>
          </motion.div>
        ))}
      </div>
    </div>
  )
}
