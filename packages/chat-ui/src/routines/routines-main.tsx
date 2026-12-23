import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { appSwitchHandler } from '../app-switch'
import { applyBrowserLayerSettings } from '../layer-env'
import { RoutinesApp } from './RoutinesApp'
import { routinesConnection } from './routines-config'
import { webRoutinesServices } from './routines-services'

// The shared flag readers in the assistant code read process.env, which a browser tab lacks.
applyBrowserLayerSettings(undefined)
const services = webRoutinesServices()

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
