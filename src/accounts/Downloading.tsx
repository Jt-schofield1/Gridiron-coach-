import { leaveOnThisDevice } from '../sync/cloud'
import { statusLabel, useCloud } from '../sync/state'
import { Button, Slab } from '../ui/kit'
import { AccountPage, goDoc } from './ui'

/** Shown while a just-joined (or newly opened) team downloads to this device. */
export function Downloading() {
  const { status, message, user, authReady } = useCloud()
  const stuck = authReady && (status === 'offline' || status === 'error' || status === 'paused')
  return (
    <AccountPage title="Opening your team" sub="Downloading the playbook and depth chart to this device. After this everything works offline.">
      <p className="font-semibold" role="status">{stuck ? statusLabel(status) : 'Downloading'}</p>
      {message && <p className="mt-2 text-muted">{message}</p>}
      {status === 'paused' && !user && <Slab className="mt-6" onClick={() => goDoc('/signin?next=/')}>Sign in to finish</Slab>}
      {stuck && <Button variant="line" className="mt-6" onClick={() => void leaveOnThisDevice()}>Set up this device on its own instead</Button>}
    </AccountPage>
  )
}
