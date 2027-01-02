import { t } from '../messages/routines'
import { useEffect, useState } from 'react'

export interface LoginItemPort {
  get: () => Promise<boolean>
  set: (enabled: boolean) => Promise<void>
}

export const desktopLoginItem: LoginItemPort = {
  get: async () => (await import('@tauri-apps/api/core')).invoke<boolean>('routines_login_item'),
  set: async (enabled) => { await (await import('@tauri-apps/api/core')).invoke('routines_set_login_item', { enabled }) },
}

/** Start at login, off until the person ticks it. Hidden until the setting could be read. */
export function LoginItem({ port = desktopLoginItem }: { port?: LoginItemPort }): React.JSX.Element | null {
  const [on, setOn] = useState<boolean | undefined>()
  const [error, setError] = useState<string | undefined>()
  useEffect(() => {
    let live = true
    port.get().then((v) => { if (live) setOn(v === true) }, () => {})
    return () => { live = false }
  }, [port])
  if (on === undefined) return null
  const change = (next: boolean) => {
    setError(undefined)
    port.set(next).then(() => setOn(next), (e) => setError(e instanceof Error ? e.message : String(e)))
  }
  return (
    <section aria-label={t('thisComputer')}>
      <h3>{t('thisComputer')}</h3>
      <label className="routine-check-row"><input type="checkbox" checked={on} onChange={(e) => change(e.target.checked)} />{' '}{t('startAieliaWhenILog')}</label>
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
