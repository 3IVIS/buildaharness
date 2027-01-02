import { t } from '../messages/plan'
import { StrictMode, useEffect, useState } from 'react'
import { safeStorage, startFailure } from '../shared-ui/safe-storage'
import { returnToConnection } from '../shared-ui/connection-return'
import { createRoot } from 'react-dom/client'
import { withLanguage } from '../shared-ui/language'
import { KeyLockGate } from '../shared-ui/KeyLockGate'
import { OpenRouterGate } from '../shared-ui/OpenRouterConnect'
import { takeOpenRouterReturn } from '../shared-ui/openrouter-session'
import { keepOpenRouterKey } from '../shared-ui/openrouter-keep'
import { SampleNote } from '../shared-ui/SampleNote'
import { appSwitchHandler } from '../app-switch'
import { incomingHandoff } from '../handoff'
import { envOverridesFromImportMetaEnv } from '../browser-config'
import { applyBrowserLayerSettings } from '../layer-env'
import { NEW_CONNECTION, toAssistantConfig } from '../shared-ui/connection'
import { forgetPlanConnection, loadOrSeedPlanConnection, loadPlanConnection, savePlanConnectionOrThrow } from './plan-config'
import { PlanApp } from './PlanApp'
import { chooseSample } from './sample-plan'
import { webPlanServices, type PlanServices } from './plan-services'

/** Set when a visitor with no key chose to keep plans of their own instead of looking at the sample. */
const OWN_KEY = 'planner:own'

/** With a key, or with plans already kept here, the visitor's own storage; otherwise the sample. */
async function open(connection: ReturnType<typeof loadPlanConnection>): Promise<{ services: PlanServices; sample: boolean }> {
  const config = toAssistantConfig(connection, envOverridesFromImportMetaEnv(import.meta.env))
  const own = await webPlanServices(config, Boolean(connection))
  // A task handed over by another app must be kept, so it never goes to the sample.
  return chooseSample(own, config, Boolean(connection || safeStorage.getItem(OWN_KEY) || incomingHandoff('new_task')))
}

/**
 * The Plan page: its own connection and storage. With no key it opens a sample plan, and plans can still be made and edited by hand;
 * a saved or changed connection rebuilds the services, and the plans (kept in their own storage) are untouched.
 */
function Root(): React.JSX.Element {
  const [connection, setConnection] = useState(loadOrSeedPlanConnection)
  const [opened, setOpened] = useState<{ services: PlanServices; sample: boolean } | undefined>()
  const [generation, setGeneration] = useState(0)
  const [error, setError] = useState<string | undefined>()

  useEffect(() => {
    let live = true
    // The shared flag readers in the assistant code read process.env, which a browser tab lacks.
    applyBrowserLayerSettings(undefined)
    open(connection)
      .then((s) => { if (live) setOpened(s) }, (e) => { if (live) setError(startFailure(e)) })
    return () => { live = false }
  }, [connection, generation])
  const rebuild = (): void => { setOpened(undefined); setGeneration((n) => n + 1) }

  if (error) return <p role="alert">{t('couldNotStart', { error })}</p>
  if (!opened) return <p>{t('openingYourPlans')}</p>
  const note = opened.sample ? (
    <SampleNote long="Changes here are not kept. Add your AI key in Settings to use Aielia on your own plans." short="Not kept."
      action={<button type="button" className="write__sample-add" onClick={() => { safeStorage.setItem(OWN_KEY, '1'); rebuild() }}>{t('startMyOwnPlan')}</button>} />
  ) : undefined
  return (
      <PlanApp
        notice={note}
        services={opened.services}
        appSwitch={appSwitchHandler('plan')}
        connection={{
          value: connection ?? NEW_CONNECTION,
          onSave: (c) => { returnToConnection(); savePlanConnectionOrThrow(c); setOpened(undefined); setConnection(loadPlanConnection()) },
          onForget: connection ? () => { returnToConnection(); forgetPlanConnection(); setOpened(undefined); setConnection(undefined) } : undefined,
        }}
        onDeleted={() => { safeStorage.removeItem(OWN_KEY); forgetPlanConnection(); setConnection(undefined); rebuild() }}
      />
  )
}

// At once, so the code leaves the address bar even while the passphrase is asked for.
takeOpenRouterReturn()
const keepKey = keepOpenRouterKey(loadOrSeedPlanConnection, savePlanConnectionOrThrow)

withLanguage(() => createRoot(document.getElementById('root')!).render(<StrictMode><KeyLockGate><OpenRouterGate keep={keepKey}><Root /></OpenRouterGate></KeyLockGate></StrictMode>))
