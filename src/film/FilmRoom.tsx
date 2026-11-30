import { useLiveQuery } from 'dexie-react-hooks'
import { useSearchParams } from 'react-router'
import { db } from '../data/db'
import { Wipe } from '../ui/kit'
import FilmView from './FilmView'
import Library from './Library'
import Tendencies from './Tendencies'

/**
 * Film room route. Views live in the URL so the back button works:
 *   /film                         library
 *   /film?film=<id>               one film (break down, review, tag)
 *   /film?film=<id>&view=calibrate
 *   /film?view=tendencies&opp=<opponent>
 */
export default function FilmRoom() {
  const [params, setParams] = useSearchParams()
  const filmId = params.get('film')
  const view = params.get('view')
  const film = useLiveQuery(() => (filmId ? db.films.get(filmId).then((f) => f ?? null) : null), [filmId])

  const go = (next: Record<string, string | null>) => {
    const p = new URLSearchParams()
    for (const [k, v] of Object.entries(next)) if (v) p.set(k, v)
    setParams(p)
  }

  let body
  if (view === 'tendencies') body = <Tendencies opponent={params.get('opp')} go={go} />
  else if (filmId && film) body = <FilmView key={film.id} film={film} calibrating={view === 'calibrate'} go={go} />
  else if (filmId && film === undefined) body = null
  else body = <Library go={go} />

  return (
    <div className="h-full bg-bg text-ink" data-testid="film-room">
      <Wipe k={filmId ?? view ?? 'library'} />
      {body}
    </div>
  )
}

export type Go = (next: Record<string, string | null>) => void
