import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createLlmClient } from '@buildaharness/aielia'
import { appSwitchHandler } from '../app-switch'
import { envOverridesFromImportMetaEnv } from '../browser-config'
import { applyBrowserLayerSettings } from '../layer-env'
import { RoutinesApp } from './RoutinesApp'
import { routinesConnection } from './routines-config'
import { webRoutinesServices, type RoutinesHost } from './routines-services'
import { toAssistantConfig } from '../write/write-config'

// The shared flag readers in the assistant code read process.env, which a browser tab lacks.
applyBrowserLayerSettings(undefined)

let connected: { key: string; model: ReturnType<NonNullable<RoutinesHost['model']>> } | undefined
/** The model for test and run now, from the page's own connection; rebuilt only when that changes. */
const model: NonNullable<RoutinesHost['model']> = () => {
  const connection = routinesConnection.load()
  const key = JSON.stringify(connection ?? null)
  if (connected?.key !== key) {
    const config = toAssistantConfig(connection, envOverridesFromImportMetaEnv(import.meta.env))
    connected = { key, model: connection && { client: createLlmClient(config, { claudeCli: () => undefined }), pricing: { backend: config.llmBackend, model: config.model } } }
  }
  return connected.model
}
const services = webRoutinesServices({ model })

/** The Routines page: its own connection and storage. */
function Root(): React.JSX.Element {
  const [connection, setConnection] = useState(routinesConnection.loadOrSeed)
  return (
    <RoutinesApp
      services={services}
      appSwitch={appSwitchHandler('routines')}
      connection={{
        value: connection ?? { provider: 'openrouter', apiKey: '' },
        onSave: (c) => { routinesConnection.save(c); setConnection(routinesConnection.load()) },
        onForget: connection ? () => { routinesConnection.forget(); setConnection(undefined) } : undefined,
      }}
      onDeleted={() => { routinesConnection.forget(); setConnection(undefined) }}
    />
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>)
