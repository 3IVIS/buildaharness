import { t } from '../messages/routines'
import { StrictMode, useEffect, useState } from 'react'
import { safeStorage, startFailure } from '../shared-ui/safe-storage'
import { createRoot } from 'react-dom/client'
import { withLanguage } from '../shared-ui/language'
import { KeyLockGate } from '../shared-ui/KeyLockGate'
import { OpenRouterGate } from '../shared-ui/OpenRouterConnect'
import { takeOpenRouterReturn } from '../shared-ui/openrouter-session'
import { keepOpenRouterKey } from '../shared-ui/openrouter-keep'
import { SampleNote } from '../shared-ui/SampleNote'
import { createLlmClient, WEB_FEATURES } from '@buildaharness/aielia'
import { appSwitchHandler } from '../app-switch'
import { envOverridesFromImportMetaEnv } from '../browser-config'
import { applyBrowserLayerSettings } from '../layer-env'
import { RoutinesApp } from './RoutinesApp'
import { forgetChatModel, routinesChat } from './routines-chat'
import { routinesConnection } from './routines-config'
import { webRoutinesServices, type RoutinesHost, type RoutinesServices } from './routines-services'
import { createSampleRoutinesServices } from './sample-routines'
import { NEW_CONNECTION, toAssistantConfig } from '../shared-ui/connection'
import { currentLayout, useLayout } from '../shared-ui/useLayout'
import { showsOwn } from './first-open'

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
const chat: NonNullable<RoutinesHost['chat']> = (counted) => {
  const connection = routinesConnection.load()
  const llm = model()?.client
  if (!connection || !llm) return undefined
  return routinesChat(toAssistantConfig(connection, envOverridesFromImportMetaEnv(import.meta.env)), counted(llm), WEB_FEATURES)
}
// Made when first asked for: opening the storage throws where the browser blocks it, which must reach the page's own message.
let own: RoutinesServices | undefined

/** Set when a visitor with no key chose to keep routines of their own instead of looking at the sample. */
const OWN_KEY = 'aielia-routines.own'

/** With a key, or with routines already kept here, the visitor's own storage; otherwise the sample. */
async function open(): Promise<{ services: RoutinesServices; sample: boolean }> {
  own ??= webRoutinesServices({ model, chat })
  const mine = showsOwn({ connected: routinesConnection.load() !== undefined, chose: safeStorage.getItem(OWN_KEY) !== null, kept: (await own.store.list()).items.length, phone: currentLayout() === 'phone' })
  return mine ? { services: own, sample: false } : { services: await createSampleRoutinesServices(), sample: true }
}

/** The Routines page: its own connection and storage. */
function Root(): React.JSX.Element {
  const phone = useLayout() === 'phone'
  const [connection, setConnection] = useState(routinesConnection.loadOrSeed)
  const [opened, setOpened] = useState<Awaited<ReturnType<typeof open>> | undefined>()
  const [error, setError] = useState<string | undefined>()
  const [generation, setGeneration] = useState(0)

  useEffect(() => {
    let live = true
    open().then((o) => { if (live) setOpened(o) }, (e) => { if (live) setError(startFailure(e)) })
    return () => { live = false }
  }, [connection, generation])

  if (error) return <p role="alert">{t('couldNotStart', { error })}</p>
  if (!opened) return <p>{t('openingYourRoutines')}</p>
  const note = opened.sample ? (
    <SampleNote long="Changes here are not kept. Add your AI key in Settings to use Aielia on your own routines." short="Not kept."
      action={!phone && <button type="button" className="write__sample-add" onClick={() => { safeStorage.setItem(OWN_KEY, '1'); setOpened(undefined); setGeneration((n) => n + 1) }}>{t('startMyOwnRoutine')}</button>} />
  ) : undefined
  return (
    <RoutinesApp
      key={opened.sample ? 'sample' : 'own'}
      notice={note}
      services={opened.services}
      appSwitch={appSwitchHandler('routines')}
      connection={{
        value: connection ?? NEW_CONNECTION,
        onSave: (c) => { routinesConnection.saveOrThrow(c); setConnection(routinesConnection.load()) },
        onForget: connection ? () => { routinesConnection.forget(); setConnection(undefined) } : undefined,
      }}
      onDeleted={() => { forgetChatModel(); routinesConnection.forget(); setConnection(undefined) }}
    />
  )
}

// At once, so the code leaves the address bar even while the passphrase is asked for.
takeOpenRouterReturn()
const keepKey = keepOpenRouterKey(routinesConnection.loadOrSeed, routinesConnection.saveOrThrow)

withLanguage(() => createRoot(document.getElementById('root')!).render(<StrictMode><KeyLockGate><OpenRouterGate keep={keepKey}><Root /></OpenRouterGate></KeyLockGate></StrictMode>))
