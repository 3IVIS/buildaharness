import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { buildRoutineAssistantOptions, createLlmClient, PersonalAssistant, suggestedModels, WEB_FEATURES } from '@buildaharness/aielia'
import { appSwitchHandler } from '../app-switch'
import { envOverridesFromImportMetaEnv } from '../browser-config'
import { applyBrowserLayerSettings } from '../layer-env'
import { RoutinesApp } from './RoutinesApp'
import { routinesConnection } from './routines-config'
import { webRoutinesServices, type RoutinesHost, type RoutinesServices } from './routines-services'
import { createSampleRoutinesServices } from './sample-routines'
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
const CHAT_MODEL_KEY = 'aielia-routines.chat-model'

const chat: NonNullable<RoutinesHost['chat']> = () => {
  const connection = routinesConnection.load()
  const llm = model()?.client
  if (!connection || !llm) return undefined
  const config = toAssistantConfig(connection, envOverridesFromImportMetaEnv(import.meta.env))
  const chosen = localStorage.getItem(CHAT_MODEL_KEY) || config.model || ''
  return {
    llm,
    model: chosen,
    suggestions: suggestedModels(config.llmBackend),
    setModel: (next) => localStorage.setItem(CHAT_MODEL_KEY, next),
    assistant: (port, memory) => PersonalAssistant.create(buildRoutineAssistantOptions({ ...config, model: chosen || config.model }, { llmClient: llm, memory, features: WEB_FEATURES }, port)),
  }
}
const own = webRoutinesServices({ model, chat })

/** Set when a visitor with no key chose to keep routines of their own instead of looking at the sample. */
const OWN_KEY = 'aielia-routines.own'

/** With a key, or with routines already kept here, the visitor's own storage; otherwise the sample. */
async function open(): Promise<{ services: RoutinesServices; sample: boolean }> {
  const mine = routinesConnection.load() !== undefined || localStorage.getItem(OWN_KEY) !== null || (await own.store.list()).items.length > 0
  return mine ? { services: own, sample: false } : { services: await createSampleRoutinesServices(), sample: true }
}

/** The Routines page: its own connection and storage. */
function Root(): React.JSX.Element {
  const [connection, setConnection] = useState(routinesConnection.loadOrSeed)
  const [opened, setOpened] = useState<Awaited<ReturnType<typeof open>> | undefined>()
  const [error, setError] = useState<string | undefined>()
  const [generation, setGeneration] = useState(0)

  useEffect(() => {
    let live = true
    open().then((o) => { if (live) setOpened(o) }, (e) => { if (live) setError(e instanceof Error ? e.message : String(e)) })
    return () => { live = false }
  }, [connection, generation])

  if (error) return <p role="alert">Could not start: {error}</p>
  if (!opened) return <p>Opening your routines…</p>
  const note = opened.sample ? (
    <div className="write__sample" role="note">
      <span className="write__sample-text"><strong>Sample.</strong> Changes here are not kept. Add your AI key in Settings to use Aielia on your own routines.</span>
      <button type="button" className="write__sample-add" onClick={() => { localStorage.setItem(OWN_KEY, '1'); setOpened(undefined); setGeneration((n) => n + 1) }}>Start my own routine</button>
    </div>
  ) : undefined
  return (
    <RoutinesApp
      key={opened.sample ? 'sample' : 'own'}
      notice={note}
      services={opened.services}
      appSwitch={appSwitchHandler('routines')}
      connection={{
        value: connection ?? { provider: 'openrouter', apiKey: '' },
        onSave: (c) => { routinesConnection.save(c); setConnection(routinesConnection.load()) },
        onForget: connection ? () => { routinesConnection.forget(); setConnection(undefined) } : undefined,
      }}
      onDeleted={() => { localStorage.removeItem(CHAT_MODEL_KEY); routinesConnection.forget(); setConnection(undefined) }}
    />
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>)
