import { useCallback } from 'react'
import { t } from '../messages/write'
import type { AssistantConfig } from '@buildaharness/aielia'
import { WriteApp } from './WriteApp'
import { desktopWritePlatform } from './desktop-platform'
import { createWriteServicesFor } from './write-services'
import { appSwitchHandler, type AppId } from '../app-switch'
import { AppHost } from '../shared-ui/AppHost'

/**
 * Write as a screen of the desktop app. It uses the app's own connection (the model, the key or the Claude CLI session, and the search key), so
 * there is no second sign-in; its articles, spending cap and permissions are its own. Loaded only when opened (see App.tsx), so the chat does
 * not carry the Write code.
 */
export default function WriteHost({ config, onClose, onSwitch, onOpened }: { config: AssistantConfig; onClose: () => void; onSwitch?: (target: AppId) => void; /** Write is up: App.tsx keeps it from then on while other apps are shown. */ onOpened?: () => void }): React.JSX.Element {
  const load = useCallback(() => desktopWritePlatform(config).then((platform) => createWriteServicesFor(config, platform)), [config])
  // Inside the desktop app the switch is in place: the chat screen takes over again.
  const appSwitch = appSwitchHandler('write', { desktop: (target) => (target !== 'chat' && onSwitch ? onSwitch(target) : onClose()), desktopApp: true })

  return (
    // Once Write is open, the way back is the Chat/Write drop-down in its title; until then (opening, or failed to start) a plain button.
    <AppHost name="Write" opening={t('openingArticles')} load={load} onClose={onClose} keepWhileLoading {...(onOpened ? { onOpened } : {})}>
      {(services, reload) => <WriteApp services={services} appSwitch={appSwitch} onDeleted={reload} />}
    </AppHost>
  )
}
