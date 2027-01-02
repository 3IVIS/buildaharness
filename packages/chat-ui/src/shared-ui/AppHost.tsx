import { t } from '../messages/shared-more'
import { startFailure } from './safe-storage'
import { useEffect, useState } from 'react'

/**
 * A screen of the desktop app that is another of the apps: its services are opened, and until they are (or when they cannot be) there is
 * a way back to the chat. `load` changes when the services must be built again (`useCallback` it); `reload` builds them again anyway,
 * after all the data was deleted.
 */
export function AppHost<T>({ name, opening, load, onClose, backClass, bodyClass, keepWhileLoading, onOpened, children }: {
  name: string
  /** What is said while the services open. */
  opening: string
  load: () => Promise<T>
  onClose: () => void
  backClass?: string
  bodyClass?: string
  /** The open screen stays up while `load` changes, so what is on it is not lost. */
  keepWhileLoading?: boolean
  /** The services opened and the screen is up. */
  onOpened?: () => void
  children: (opened: T, reload: () => void) => React.ReactNode
}): React.JSX.Element {
  const [opened, setOpened] = useState<{ value: T } | undefined>()
  const [error, setError] = useState<string | undefined>()
  const [fresh, setFresh] = useState(0)

  useEffect(() => {
    let live = true
    if (!keepWhileLoading) setOpened(undefined)
    setError(undefined)
    load().then((value) => { if (live) setOpened({ value }) }, (e) => { if (live) setError(startFailure(e)) })
    return () => { live = false }
  }, [load, fresh, keepWhileLoading])

  const up = opened !== undefined
  useEffect(() => { if (up) onOpened?.() }, [up]) // eslint-disable-line react-hooks/exhaustive-deps

  const reload = (): void => { setOpened(undefined); setFresh((n) => n + 1) }
  const waiting = error ? <p role="alert">{t('couldNotStart', { name, error })}</p> : <p>{opening}</p>

  return (
    <div className="write-host">
      {opened ? children(opened.value, reload) : (
        <>
          <div className="write-host__bar"><button type="button" className={backClass} onClick={onClose}>{t('backToChat')}</button></div>
          {bodyClass ? <div className={bodyClass}>{waiting}</div> : waiting}
        </>
      )}
    </div>
  )
}
