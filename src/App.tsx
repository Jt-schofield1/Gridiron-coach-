import { useEffect, type ReactNode } from 'react'
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router'
import { useApp } from './app/store'
import Shell from './app/Shell'
import Onboarding from './onboarding/Onboarding'
import Home from './home/Home'
import RosterPage from './roster/RosterPage'
import DepthPage from './roster/DepthPage'
import SimRoute from './sim3d/SimRoute'
import StaffPage from './accounts/StaffPage'
import { Downloading } from './accounts/Downloading'
import { bootCloud } from './sync/cloud'
import { useCloud } from './sync/state'
import { lazy, Suspense } from 'react'
const PlaybookPage = lazy(() => import('./playbook/PlaybookPage'))
const FilmRoom = lazy(() => import('./film/FilmRoom'))
const SignInPage = lazy(() => import('./accounts/SignInPage'))
const JoinPage = lazy(() => import('./accounts/JoinPage'))

function Gate({ children }: { children: ReactNode }) {
  const { team, loaded } = useApp()
  const linked = useCloud((s) => !!s.link)
  if (!loaded) return null
  // Linked to a cloud team whose data hasn't arrived yet (just joined, or opened on a new device).
  if (!team) return linked ? <Downloading /> : <Navigate to="/welcome" replace />
  return children
}

const router = createBrowserRouter([
  { path: '/welcome', element: <Onboarding /> },
  { path: '/signin', element: <Suspense fallback={null}><SignInPage /></Suspense> },
  { path: '/join/:teamId/:code', element: <Suspense fallback={null}><JoinPage /></Suspense> },
  {
    path: '/', element: <Gate><Shell /></Gate>,
    children: [
      { index: true, element: <Home /> },
      { path: 'roster', element: <RosterPage /> },
      { path: 'depth', element: <DepthPage /> },
      { path: 'playbook', element: <Suspense fallback={null}><div className="h-full"><PlaybookPage /></div></Suspense> },
      { path: 'sim', element: <SimRoute /> },
      { path: 'film', element: <Suspense fallback={null}><div className="h-full"><FilmRoom /></div></Suspense> },
      { path: 'staff', element: <StaffPage /> },
    ],
  },
])

export default function App() {
  const load = useApp((s) => s.load)
  // Know this device's cloud link before deciding where to send it; Firebase itself loads in the background.
  useEffect(() => { void bootCloud().finally(load) }, [load])
  return <RouterProvider router={router} />
}
