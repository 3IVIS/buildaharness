import { useEffect, useState } from 'react'
import type { NewAppScreenProps } from '../app-screens'
import { appSwitchHandler } from '../app-switch'
import { LoginItem } from './LoginItem'
import '../write/write.css'
import './routines.css'
import { desktopRoutinesKit, desktopRoutinesServices, type RoutinesKit } from './desktop-platform'
import { RoutinesApp } from './RoutinesApp'
import type { RoutinesServices } from './routines-services'

/**
 * Routines as a screen of the desktop app: the app's own model connection, the files the command line uses, pages and search fetched
 * from Rust and the mail account of the Email screen. Loaded only when opened (see app-screens.ts). Schedules are run by background.ts, which the app starts.
 */
export default function RoutinesHost({ config, onClose, onSwitch, kit }: NewAppScreenProps & { kit?: RoutinesKit }): React.JSX.Element {
  const [opened, setOpened] = useState<{ services: RoutinesServices; problem?: string } | undefined>()
  const [error, setError] = useState<string | undefined>()

  useEffect(() => {
    let live = true
    setOpened(undefined)
    setError(undefined)
    Promise.resolve(kit ?? desktopRoutinesKit(config))
      .then((k) => ({ services: desktopRoutinesServices(config, k), problem: k.mail.problem }))
      .then((o) => { if (live) setOpened(o) }, (e) => { if (live) setError(e instanceof Error ? e.message : String(e)) })
    return () => { live = false }
  }, [config, kit])

  const appSwitch = appSwitchHandler('routines', { desktop: (target) => (target === 'chat' ? onClose() : onSwitch(target)), desktopApp: true })

  return (
    <div className="write-host">
      {opened ? (
        <RoutinesApp desktop services={opened.services} appSwitch={appSwitch} appSettings={<LoginItem />} notice={opened.problem ? <p role="alert" className="routine-hostnote">Email is not available: {opened.problem}</p> : undefined} />
      ) : (
        <>
          <div className="write-host__bar"><button type="button" className="routines-back" onClick={onClose}>← Back to chat</button></div>
          <div className="routines-fail">{error ? <p role="alert">Routines could not start: {error}</p> : <p>Opening your routines…</p>}</div>
        </>
      )}
    </div>
  )
}
