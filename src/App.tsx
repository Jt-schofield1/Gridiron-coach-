import { useEffect, type ReactNode } from 'react'
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router'
import { useApp } from './app/store'
import Shell from './app/Shell'
import Onboarding from './onboarding/Onboarding'
import Home from './home/Home'
import RosterPage from './roster/RosterPage'
import DepthPage from './roster/DepthPage'
import Placeholder from './app/Placeholder'
import { lazy, Suspense } from 'react'
const PlaybookPage = lazy(() => import('./playbook/PlaybookPage'))
const FilmRoom = lazy(() => import('./film/FilmRoom'))

function Gate({ children }: { children: ReactNode }) {
  const { team, loaded } = useApp()
  if (!loaded) return null
  if (!team) return <Navigate to="/welcome" replace />
  return children
}

const router = createBrowserRouter([
  { path: '/welcome', element: <Onboarding /> },
  {
    path: '/', element: <Gate><Shell /></Gate>,
    children: [
      { index: true, element: <Home /> },
      { path: 'roster', element: <RosterPage /> },
      { path: 'depth', element: <DepthPage /> },
      { path: 'playbook', element: <Suspense fallback={null}><div className="h-full"><PlaybookPage /></div></Suspense> },
      { path: 'sim', element: <Placeholder title="3D Sim" /> },
      { path: 'film', element: <Suspense fallback={null}><div className="h-full"><FilmRoom /></div></Suspense> },
    ],
  },
])

export default function App() {
  const load = useApp((s) => s.load)
  useEffect(() => { load() }, [load])
  return <RouterProvider router={router} />
}
