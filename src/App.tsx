import { lazy, Suspense, useEffect, type ReactNode } from 'react'
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router'
import { useApp } from './app/store'
import Shell from './app/Shell'
import Home from './home/Home'
import SimRoute from './sim3d/SimRoute'
// Split off everything a returning coach doesn't need on first paint. Onboarding and Settings
// also carry the color engine (culori); startup paints from the team's cached theme instead.
const Onboarding = lazy(() => import('./onboarding/Onboarding'))
const SettingsPage = lazy(() => import('./settings/SettingsPage'))
const RosterPage = lazy(() => import('./roster/RosterPage'))
const DepthPage = lazy(() => import('./roster/DepthPage'))
const PlaybookPage = lazy(() => import('./playbook/PlaybookPage'))
const FilmRoom = lazy(() => import('./film/FilmRoom'))

function Gate({ children }: { children: ReactNode }) {
  const { team, loaded } = useApp()
  if (!loaded) return null
  if (!team) return <Navigate to="/welcome" replace />
  return children
}

const page = (el: ReactNode) => <Suspense fallback={null}>{el}</Suspense>

const router = createBrowserRouter([
  { path: '/welcome', element: page(<Onboarding />) },
  {
    path: '/', element: <Gate><Shell /></Gate>,
    children: [
      { index: true, element: <Home /> },
      { path: 'roster', element: page(<RosterPage />) },
      { path: 'depth', element: page(<DepthPage />) },
      { path: 'playbook', element: page(<div className="h-full"><PlaybookPage /></div>) },
      { path: 'sim', element: <SimRoute /> },
      { path: 'film', element: page(<div className="h-full"><FilmRoom /></div>) },
      { path: 'settings', element: page(<SettingsPage />) },
    ],
  },
])

export default function App() {
  const load = useApp((s) => s.load)
  useEffect(() => { load() }, [load])
  return <RouterProvider router={router} />
}
