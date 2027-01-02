import { StrictMode, useEffect, useState } from 'react'
import { startFailure } from '../shared-ui/safe-storage'
import { returnToConnection } from '../shared-ui/connection-return'
import { createRoot } from 'react-dom/client'
import { applyLanguage } from '../shared-ui/language'
import { KeyLockGate } from '../shared-ui/KeyLockGate'
import { OpenRouterGate } from '../shared-ui/OpenRouterConnect'
import { takeOpenRouterReturn } from '../shared-ui/openrouter-session'
import { keepOpenRouterKey } from '../shared-ui/openrouter-keep'
import { envOverridesFromImportMetaEnv } from '../browser-config'
import { applyBrowserLayerSettings } from '../layer-env'
import { WriteApp } from './WriteApp'
import { FirstRun } from './FirstRun'
import { cleanConnection, toAssistantConfig, webProxyOf, type Connection } from '../shared-ui/connection'
import { forgetConnection, loadConnection, loadOrSeedConnection, saveConnection } from './write-config'
import { createWriteServices, type WriteServices } from './write-services'
import { createSampleServices } from './sample-services'
import { appSwitchHandler } from '../app-switch'

const CONNECTION_NOT_KEPT = 'This browser would not store your connection (its storage is full or blocked). It works until you close this page; you will have to enter the key again next time.'

/**
 * The Write page's own connection (its own storage and settings, apart from the Chat page): with no key it opens a sample article to look around in
 * (the key form is one click away), and with a key it opens the visitor's own articles.
 * Saving changed connection settings rebuilds the services; articles live in their own storage and are untouched.
 */
function Root(): React.JSX.Element {
  const [connection, setConnection] = useState<Connection | undefined>(loadOrSeedConnection)
  const [services, setServices] = useState<WriteServices | undefined>()
  const [error, setError] = useState<string | undefined>()
  // The browser would not keep the connection: it is used for this visit, and said to be.
  const [notKept, setNotKept] = useState(false)
  const connect = (c: Connection): void => {
    const kept = saveConnection(c)
    setNotKept(!kept)
    setConnection(kept ? loadConnection() : cleanConnection(c))
  }
  // The visitor asked to add a key from the sample.
  const [settingUp, setSettingUp] = useState(false)
  // "Delete all my data" on the sample builds it anew; there is no connection change to do that.
  const [generation, setGeneration] = useState(0)

  useEffect(() => {
    if (!connection) {
      setServices(undefined)
      if (settingUp) return
      let live = true
      createSampleServices().then((s) => { if (live) setServices(s) }, (e) => setError(startFailure(e)))
      return () => { live = false }
    }
    let live = true
    // The shared flag readers in the assistant code read process.env, which a browser tab lacks ("process is not defined").
    applyBrowserLayerSettings(undefined)
    const defaults = envOverridesFromImportMetaEnv(import.meta.env)
    createWriteServices(toAssistantConfig(connection, defaults), webProxyOf(connection, defaults), connection.githubToken).then((s) => { if (live) setServices(s) }, (e) => setError(startFailure(e)))
    return () => { live = false }
  }, [connection, settingUp, generation])

  if (error) return <p role="alert">Could not start: {error}</p>
  if (!connection && settingUp) return <FirstRun onSave={(c) => { setSettingUp(false); connect(c) }} onBack={() => setSettingUp(false)} />
  if (!services) return <p>{connection ? 'Opening your articles…' : 'Opening the sample…'}</p>
  return (
    <WriteApp
      services={services}
      appSwitch={appSwitchHandler('write')}
      onDeleted={() => { setServices(undefined); setConnection(loadConnection()); setGeneration((n) => n + 1) }}
      startNotice={notKept ? CONNECTION_NOT_KEPT : undefined}
      sample={connection ? undefined : { onAddKey: () => setSettingUp(true) }}
      connection={connection ? {
        value: connection,
        onSave: (c) => { returnToConnection(); setServices(undefined); connect(c) },
        onForget: () => { returnToConnection(); forgetConnection(); setServices(undefined); setConnection(undefined) },
      } : undefined}
    />
  )
}

// At once, so the code leaves the address bar even while the passphrase is asked for.
takeOpenRouterReturn()
const keepKey = keepOpenRouterKey(loadOrSeedConnection, saveConnection)

applyLanguage()
createRoot(document.getElementById('root')!).render(<StrictMode><KeyLockGate><OpenRouterGate keep={keepKey}><Root /></OpenRouterGate></KeyLockGate></StrictMode>)
