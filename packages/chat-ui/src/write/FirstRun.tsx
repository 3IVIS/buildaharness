import { useState } from 'react'
import { ConnectionSettings } from '../shared-ui/ConnectionSettings'
import { DialogProvider } from '../shared-ui/dialogs'
import { SetupScreen } from '../shared-ui/SetupScreen'
import { BACK_VIEW, useBackCloses } from '../shared-ui/back-layers'
import { AppSwitcher } from '../components/AppSwitcher'
import { appSwitchHandler } from '../app-switch'
import type { Connection } from '../shared-ui/connection'
import { NEW_CONNECTION } from '../shared-ui/connection'

/** Adding a key (from the sample): just how to reach a model. OpenRouter comes first, since one key there reaches many models. Everything else is in Settings, when it is wanted. */
export function FirstRun({ onSave, onBack }: { onSave: (c: Connection) => void; onBack: () => void }): React.JSX.Element {
  const [draft] = useState<Connection>(NEW_CONNECTION)
  // The same Chat/Write drop-down as inside the app, so a first-time visitor can still reach Chat from here.
  const appSwitch = appSwitchHandler('write')
  // The browser's Back returns to the sample, as the link above the heading does, instead of leaving the page.
  useBackCloses(true, onBack, BACK_VIEW)
  return (
    <SetupScreen title={appSwitch ? <AppSwitcher current="write" onSelect={appSwitch} /> : 'Write'}>
      <button type="button" className="write__link write__setupback" onClick={onBack}>← Back to the sample</button>
      <h2>Connect your AI</h2>
      <p className="write__muted">Aielia has no account of its own. Add a key from a model provider to write with it; the key stays in this browser.</p>
      <DialogProvider><ConnectionSettings value={draft} onSave={onSave} showWeb={false} /></DialogProvider>
    </SetupScreen>
  )
}
