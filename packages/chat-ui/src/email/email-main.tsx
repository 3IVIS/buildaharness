import { t } from '../messages/email'
import { StrictMode, useEffect, useState } from 'react'
import { startFailure } from '../shared-ui/safe-storage'
import { createRoot } from 'react-dom/client'
import { withLanguage } from '../shared-ui/language'
import { BACK_VIEW, useBackCloses } from '../shared-ui/back-layers'
import { KeyLockGate } from '../shared-ui/KeyLockGate'
import { FirstRun } from './FirstRun'
import { SampleMailboxView } from './SampleMailboxView'
import { createSampleMailbox, type SampleMailbox } from './sample-mode'
import { loadEmailConnection, saveEmailConnectionOrThrow, type EmailConnection } from './email-config'
import { registerEmailServiceWorker } from './register-sw'
import { appSwitchHandler } from '../app-switch'
import '../shared-ui/styles/index.css'

/**
 * With no mail account the page opens the sample mailbox (the invented mailbox over the fake provider); first run, the two connection steps, is one click
 * away. Connecting a real mail account is wired in a later phase, so `account` is false for now and first run keeps asking for it.
 */
function Root(): React.JSX.Element {
  const [connection, setConnection] = useState<EmailConnection | undefined>(() => loadEmailConnection())
  const [settingUp, setSettingUp] = useState(false)
  const [sample, setSample] = useState<SampleMailbox | undefined>()
  const [error, setError] = useState<string | undefined>()
  // The browser's Back returns from the Connect screen to the mailbox rather than leaving the page.
  useBackCloses(settingUp, () => setSettingUp(false), BACK_VIEW)

  useEffect(() => {
    if (settingUp) return
    let live = true
    createSampleMailbox().then((s) => { if (live) setSample(s) }, (e) => setError(startFailure(e)))
    return () => { live = false }
  }, [settingUp])

  if (error) return <p role="alert">{t('couldNotStart', { error })}</p>
  if (settingUp) {
    return (
      <FirstRun
        state={{ account: false, connection: !!connection }}
        onSaveConnection={(c) => { saveEmailConnectionOrThrow(c); setConnection(loadEmailConnection()) }}
        onSample={() => setSettingUp(false)}
      />
    )
  }
  if (!sample) return <p>{t('openingTheSampleMailbox')}</p>
  return <SampleMailboxView sample={sample} onConnect={() => setSettingUp(true)} appSwitch={appSwitchHandler('email')} />
}

if (import.meta.env?.PROD) void registerEmailServiceWorker()
withLanguage(() => createRoot(document.getElementById('root')!).render(<StrictMode><KeyLockGate><Root /></KeyLockGate></StrictMode>))
