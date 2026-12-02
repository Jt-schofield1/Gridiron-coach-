import { lazy, Suspense, useEffect, type ReactNode } from 'react'
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router'
import { useApp } from './app/store'
import Shell from './app/Shell'
import Home from './home/Home'
import SimRoute from './sim3d/SimRoute'
import StaffPage from './accounts/StaffPage'
import { Downloading } from './accounts/Downloading'
import { bootCloud } from './sync/cloud'
import { useCloud } from './sync/state'
// Split off everything a returning coach doesn't need on first paint. Onboarding and Settings
// also carry the color engine (culori); startup paints from the team's cached theme instead.
const Onboarding = lazy(() => import('./onboarding/Onboarding'))
const SettingsPage = lazy(() => import('./settings/SettingsPage'))
const RosterPage = lazy(() => import('./roster/RosterPage'))
const DepthPage = lazy(() => import('./roster/DepthPage'))
const PlaybookPage = lazy(() => import('./playbook/PlaybookPage'))
const FilmRoom = lazy(() => import('./film/FilmRoom'))
const SignInPage = lazy(() => import('./accounts/SignInPage'))
const JoinPage = lazy(() => import('./accounts/JoinPage'))
const PrintPage = lazy(() => import('./print/PrintPage'))

function Gate({ children }: { children: ReactNode }) {
  const { team, loaded } = useApp()
  const linked = useCloud((s) => !!s.link)
  if (!loaded) return null
  // Linked to a cloud team whose data hasn't arrived yet (just joined, or opened on a new device).
  if (!team) return linked ? <Downloading /> : <Navigate to="/welcome" replace />
  return children
}

const page = (el: ReactNode) => <Suspense fallback={null}>{el}</Suspense>

const router = createBrowserRouter([
  { path: '/welcome', element: page(<Onboarding />) },
  { path: '/signin', element: page(<SignInPage />) },
  { path: '/join/:teamId/:code', element: page(<JoinPage />) },
  // Print sheets stand alone (no nav): the page is the paper.
  { path: '/print/:kind', element: <Gate>{page(<PrintPage />)}</Gate> },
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
      { path: 'staff', element: <StaffPage /> },
    ],
  },
])

export default function App() {
  const load = useApp((s) => s.load)
  // Know this device's cloud link before deciding where to send it; Firebase itself loads in the background.
  useEffect(() => { void bootCloud().finally(load) }, [load])
  // Once the first screen is up, fetch the everyday screens in the background so the route
  // transition reveals a finished page instead of a blank one (film and 3D stay on demand: they're heavy).
  useEffect(() => {
    const t = setTimeout(() => {
      void import('./roster/RosterPage'); void import('./roster/DepthPage'); void import('./playbook/PlaybookPage'); void import('./settings/SettingsPage')
    }, 1200)
    return () => clearTimeout(t)
  }, [])
  return <RouterProvider router={router} />
}
