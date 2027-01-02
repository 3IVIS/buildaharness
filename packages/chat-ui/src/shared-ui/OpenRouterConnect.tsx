import { t } from '../messages/shared'
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { openRouterKeyPageUrl } from '@buildaharness/runtime'
import {
  SUGGESTED_LIMIT_USD, abandonOpenRouterRequest, beginOpenRouterConnect, canConnectOpenRouter, finishOpenRouterConnect, takeOpenRouterReturn,
} from './openrouter-session'
import './openrouter-connect.css'
import { withNodes } from '../messages/with-nodes'

const CREDITS_URL = 'https://openrouter.ai/settings/credits'
const KEYS_URL = 'https://openrouter.ai/keys'

/** Set by the gate: a page that does not handle the return offers no button. */
const Offered = createContext(false)

/** Why the button is off, when something typed here would be lost by leaving the page. */
export interface OpenRouterConnectProps {
  blocked?: string
  /** Drops the explanation, where there is no room for it. */
  short?: boolean
}

/** Whether this page shows the button, for the words around it. */
export const useOpenRouterOffered = (): boolean => useContext(Offered)

/** "Connect with OpenRouter", wherever a key is asked for. Renders nothing where it cannot work. */
export function OpenRouterConnect({ blocked, short }: OpenRouterConnectProps): React.JSX.Element | null {
  const offered = useContext(Offered)
  const [leaving, setLeaving] = useState(false)
  const [error, setError] = useState<string | undefined>()
  useEffect(() => {
    // Back from OpenRouter with the browser's Back button, the page is shown as it was left.
    const shown = (e: PageTransitionEvent): void => { if (e.persisted) setLeaving(false) }
    window.addEventListener('pageshow', shown)
    return () => window.removeEventListener('pageshow', shown)
  }, [])
  if (!offered) return null
  const connect = (): void => {
    setLeaving(true)
    setError(undefined)
    beginOpenRouterConnect().catch((e: unknown) => { setLeaving(false); setError(e instanceof Error ? e.message : String(e)) })
  }
  return (
    <div className="orc">
      <button type="button" className="orc__button" disabled={leaving || Boolean(blocked)} onClick={connect}>
        {leaving ? t('openingRouter') : t('connectRouter')}
      </button>
      {blocked && <p className="orc__note">{blocked}</p>}
      {error && <p className="orc__error" role="alert">{error}</p>}
      {!short && (
        <p className="orc__note">
          {withNodes(t('routerEasiest', { limit: SUGGESTED_LIMIT_USD }), { credit: <a href={CREDITS_URL} target="_blank" rel="noopener noreferrer">{t('routerCredit')}</a> })}
        </p>
      )}
    </div>
  )
}

type State = { kind: 'idle' } | { kind: 'working' } | { kind: 'done'; keyPage: string } | { kind: 'failed'; message: string }

/**
 * Stands before a page that offers the button. When the person arrives back from OpenRouter the key is fetched and kept (`keep`, the same
 * way a pasted key is) before the page is built, so it starts connected; what went wrong is said over the page, with a way to try again.
 */
export function OpenRouterGate({ keep, children }: { keep: (key: string) => unknown; children: React.ReactNode }): React.JSX.Element {
  const [arrival] = useState(takeOpenRouterReturn)
  const [state, setState] = useState<State>(() =>
    arrival.kind === 'code' ? { kind: 'working' } : arrival.kind === 'failed' ? { kind: 'failed', message: arrival.message } : { kind: 'idle' })
  const keeper = useRef(keep)
  useEffect(() => {
    if (arrival.kind !== 'code') return
    let live = true
    finishOpenRouterConnect(arrival.code, arrival.verifier, keeper.current)
      .then(openRouterKeyPageUrl)
      .then((keyPage) => { if (live) setState({ kind: 'done', keyPage }) })
      .catch((e: unknown) => { if (live) setState({ kind: 'failed', message: e instanceof Error ? e.message : String(e) }) })
    return () => { live = false }
  }, [arrival])
  useEffect(() => {
    const shown = (e: PageTransitionEvent): void => {
      if (e.persisted && abandonOpenRouterRequest()) setState({ kind: 'failed', message: t('cameBack') })
    }
    window.addEventListener('pageshow', shown)
    return () => window.removeEventListener('pageshow', shown)
  }, [])

  if (state.kind === 'working') return <p className="orc__working" role="status">{t('connecting')}</p>
  const close = (): void => setState({ kind: 'idle' })
  return (
    <Offered.Provider value={canConnectOpenRouter()}>
      {children}
      {state.kind === 'done' && (
        <div className="orc__notice" role="status">
          <p><strong>{t('connected')}</strong> {t('keyKept')}</p>
          <p>{withNodes(t('checkLimit'), { key: <a href={state.keyPage} target="_blank" rel="noopener noreferrer">{t('thisKey')}</a>, all: <a href={KEYS_URL} target="_blank" rel="noopener noreferrer">{t('allKeys')}</a> })}</p>
          <button type="button" className="orc__close" onClick={close}>{t('ok')}</button>
        </div>
      )}
      {state.kind === 'failed' && (
        <div className="orc__notice" role="alert">
          <p><strong>{t('notConnected')}</strong> {state.message}</p>
          <OpenRouterConnect short />
          <p className="orc__note">{t('addYourself')}</p>
          <button type="button" className="orc__close" onClick={close}>{t('close')}</button>
        </div>
      )}
    </Offered.Provider>
  )
}
