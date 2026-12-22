import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect } from 'react'
import { useSearchParams } from 'react-router'
import { db } from '../data/db'
import { Wipe } from '../ui/kit'
import FilmView from './FilmView'
import Library from './Library'
import { useRunner } from './runner'
import Tendencies from './Tendencies'
import TheirPlaybook from './TheirPlaybook'

/**
 * Film room route. Views live in the URL so the back button works:
 *   /film                         library
 *   /film?film=<id>               one film (break down, review, tag)
 *   /film?film=<id>&view=field&play=<playId>   (line up the field on one play)
 *   /film?film=<id>&play=<playId>&only=<id,id,...>&tell=<label>   (from the scouting report)
 *   /film?view=tendencies&opp=<opponent>[&tell=<tell id>]
 *   /film?view=theirbook&opp=<opponent>   or   /film?view=theirbook&film=<id>   (their playbook, rebuilt from film)
 */
export default function FilmRoom() {
  const [params, setParams] = useSearchParams()
  const filmId = params.get('film')
  const view = params.get('view')
  // Pick up breakdowns that were waiting or running before a reload.
  useEffect(() => { void useRunner.getState().resume() }, [])
  const film = useLiveQuery(() => (filmId ? db.films.get(filmId).then((f) => f ?? null) : null), [filmId])

  const go = (next: Record<string, string | null>) => {
    const p = new URLSearchParams()
    for (const [k, v] of Object.entries(next)) if (v) p.set(k, v)
    setParams(p)
  }

  let body
  if (view === 'theirbook') body = <TheirPlaybook opponent={params.get('opp')} filmId={filmId} go={go} />
  else if (view === 'tendencies') body = <Tendencies opponent={params.get('opp')} tell={params.get('tell')} go={go} />
  else if (filmId && film) {
    const focus = { play: params.get('play'), only: params.get('only')?.split(',').filter(Boolean) ?? null, label: params.get('tell') }
    body = <FilmView key={film.id} film={film} adjust={view === 'field' || view === 'calibrate' ? params.get('play') ?? '' : null} go={go} focus={focus} />
  }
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
