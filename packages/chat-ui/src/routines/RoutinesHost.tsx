import { t } from '../messages/routines'
import { useCallback } from 'react'
import type { NewAppScreenProps } from '../app-screens'
import { appSwitchHandler } from '../app-switch'
import { AppHost } from '../shared-ui/AppHost'
import { LoginItem } from './LoginItem'
import '../shared-ui/styles/index.css'
import './routines.css'
import { desktopRoutinesKit, desktopRoutinesServices, type RoutinesKit } from './desktop-platform'
import { RoutinesApp } from './RoutinesApp'

/**
 * Routines as a screen of the desktop app: the app's own model connection, the files the command line uses, pages and search fetched
 * from Rust and the mail account of the Email screen. Loaded only when opened (see app-screens.ts). Schedules are run by background.ts, which the app starts.
 */
export default function RoutinesHost({ config, onClose, onSwitch, kit }: NewAppScreenProps & { kit?: RoutinesKit }): React.JSX.Element {
  const load = useCallback(() => Promise.resolve(kit ?? desktopRoutinesKit(config))
    .then((k) => ({ services: desktopRoutinesServices(config, k), problem: k.mail.problem })), [config, kit])
  const appSwitch = appSwitchHandler('routines', { desktop: (target) => (target === 'chat' ? onClose() : onSwitch(target)), desktopApp: true })

  return (
    <AppHost name="Routines" opening="Opening your routines…" load={load} onClose={onClose} backClass="routines-back" bodyClass="routines-fail">
      {({ services, problem }) => <RoutinesApp desktop services={services} appSwitch={appSwitch} appSettings={<LoginItem />} notice={problem ? <p role="alert" className="routine-hostnote">{t('emailIsNotAvailable', { problem })}</p> : undefined} />}
    </AppHost>
  )
}
