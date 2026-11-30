import { useEffect } from 'react'
import { teamName } from '../data/labels'
import { useApp } from './store'

/**
 * Sets the tab title to "Roster, Riverside Hawks". Pass null for the team name alone.
 * Shell sets a title for every route from its path; a page that calls this hook itself wins,
 * because Shell's title effect runs before the routed page's (it renders ahead of <Outlet />).
 */
export function useDocumentTitle(section: string | null) {
  const team = useApp((s) => s.team)
  const name = team ? teamName(team) : 'Gridiron Coach'
  useEffect(() => {
    document.title = section ? `${section}, ${name}` : name
  }, [section, name])
}
