import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { appSwitchHandler } from '../app-switch'
import { envOverridesFromImportMetaEnv } from '../browser-config'
import { applyBrowserLayerSettings } from '../layer-env'
import { toAssistantConfig } from '../write/write-config'
import { forgetPlanConnection, loadOrSeedPlanConnection, loadPlanConnection, savePlanConnection } from './plan-config'
import { PlanApp } from './PlanApp'
import { webPlanServices, type PlanServices } from './plan-services'

/**
 * The Plan page: its own connection and storage. With no key the plans can still be made and edited by hand; a saved or changed
 * connection rebuilds the services, and the plans (kept in their own storage) are untouched.
 */
function Root(): React.JSX.Element {
  const [connection, setConnection] = useState(loadOrSeedPlanConnection)
  const [services, setServices] = useState<PlanServices | undefined>()
  const [error, setError] = useState<string | undefined>()

  useEffect(() => {
    let live = true
    // The shared flag readers in the assistant code read process.env, which a browser tab lacks.
    applyBrowserLayerSettings(undefined)
    webPlanServices(toAssistantConfig(connection, envOverridesFromImportMetaEnv(import.meta.env)), Boolean(connection))
      .then((s) => { if (live) setServices(s) }, (e) => { if (live) setError(e instanceof Error ? e.message : String(e)) })
    return () => { live = false }
  }, [connection])

  if (error) return <p role="alert">Could not start: {error}</p>
  if (!services) return <p>Opening your plans…</p>
  return (
    <PlanApp
      services={services}
      appSwitch={appSwitchHandler('plan')}
      connection={{
        value: connection ?? { provider: 'openrouter', apiKey: '' },
        onSave: (c) => { savePlanConnection(c); setServices(undefined); setConnection(loadPlanConnection()) },
        onForget: connection ? () => { forgetPlanConnection(); setServices(undefined); setConnection(undefined) } : undefined,
      }}
    />
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>)
