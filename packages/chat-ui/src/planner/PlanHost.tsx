import { useEffect, useState } from 'react'
import type { NewAppScreenProps } from '../app-screens'
import { appSwitchHandler } from '../app-switch'
import { desktopPlanPlatform } from './desktop-platform'
import { PlanApp } from './PlanApp'
import { createPlanServices, type PlanServices } from './plan-services'

/**
 * Plan as a screen of the desktop app. It uses the app's own connection, so there is no second sign-in; its plans, spending cap and permissions
 * are its own. Loaded only when opened (see app-screens.ts).
 */
export default function PlanHost({ config, onClose, onSwitch }: NewAppScreenProps): React.JSX.Element {
  const [services, setServices] = useState<PlanServices | undefined>()
  const [error, setError] = useState<string | undefined>()
  // Bumped after all the data was deleted, so the services are built again from the empty store.
  const [fresh, setFresh] = useState(0)

  useEffect(() => {
    let live = true
    setServices(undefined)
    setError(undefined)
    desktopPlanPlatform(config)
      .then((platform) => createPlanServices(config, platform))
      .then((s) => { if (live) setServices(s) }, (e) => { if (live) setError(e instanceof Error ? e.message : String(e)) })
    return () => { live = false }
  }, [config, fresh])

  const appSwitch = appSwitchHandler('plan', { desktop: (target) => (target === 'chat' ? onClose() : onSwitch(target)), desktopApp: true })

  return (
    <div className="write-host">
      {services ? <PlanApp services={services} appSwitch={appSwitch} onDeleted={() => setFresh((n) => n + 1)} /> : (
        <>
          <div className="write-host__bar"><button type="button" onClick={onClose}>← Back to chat</button></div>
          {error ? <p role="alert">Plan could not start: {error}</p> : <p>Opening your plans…</p>}
        </>
      )}
    </div>
  )
}
