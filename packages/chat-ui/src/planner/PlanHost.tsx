import { useCallback } from 'react'
import type { NewAppScreenProps } from '../app-screens'
import { appSwitchHandler } from '../app-switch'
import { AppHost } from '../shared-ui/AppHost'
import { desktopPlanPlatform } from './desktop-platform'
import { PlanApp } from './PlanApp'
import { createPlanServices } from './plan-services'

/**
 * Plan as a screen of the desktop app. It uses the app's own connection, so there is no second sign-in; its plans, spending cap and permissions
 * are its own. Loaded only when opened (see app-screens.ts).
 */
export default function PlanHost({ config, onClose, onSwitch }: NewAppScreenProps): React.JSX.Element {
  const load = useCallback(() => desktopPlanPlatform(config).then((platform) => createPlanServices(config, platform)), [config])
  const appSwitch = appSwitchHandler('plan', { desktop: (target) => (target === 'chat' ? onClose() : onSwitch(target)), desktopApp: true })

  return (
    <AppHost name="Plan" opening="Opening your plans…" load={load} onClose={onClose}>
      {(services, reload) => <PlanApp services={services} appSwitch={appSwitch} onDeleted={reload} />}
    </AppHost>
  )
}
