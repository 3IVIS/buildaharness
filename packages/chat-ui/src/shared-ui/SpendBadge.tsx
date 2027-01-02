import { t } from '../messages/connection'
import { callTypeLabel } from '@buildaharness/aielia'
import { useState } from 'react'
import { useDismiss } from './useDismiss'
import { placeBy } from './place-by'
import './spend.css'

interface Props {
  usd: number
  /** Input plus output tokens used so far. */
  tokens?: number
  /** Dollars and calls for each kind of call, biggest first. */
  byType: { id: string; usd: number; calls: number }[]
  hostName?: 'browser' | 'app'
}

/** What has been spent, always in the status line; opening it says where it went. */
export function SpendBadge({ usd, tokens, byType, hostName = 'browser' }: Props): React.JSX.Element {
  const box = useDismiss()
  const [place, setPlace] = useState<React.CSSProperties | undefined>(undefined)
  return (
    <details ref={box} className="write__spend" onToggle={(e) => setPlace(e.currentTarget.open ? placeBy(e.currentTarget, 320) : undefined)}>
      <summary title={hostName === 'app' ? t('spentApp') : t('spentBrowser')} aria-label={`${hostName === 'app' ? t('spentApp') : t('spentBrowser')}: $${usd.toFixed(2)}${tokens === undefined ? '' : `, ${t('tokens', { count: tokens })}`}`}><span>{tokens !== undefined && <span className="write__spendtokens">{`${t('tokens', { count: tokens })} · `}</span>}${usd < 1 ? usd.toFixed(3) : usd.toFixed(2)}</span></summary>
      <div className="write__spendpop" style={place}>
        <div className="write__muted">{hostName === 'app' ? t('spentApp') : t('spentBrowser')}: ${usd.toFixed(2)}</div>
        {tokens !== undefined && <div className="write__muted">{t('tokensTotal', { count: tokens })}</div>}
        {byType.length === 0 ? <div className="write__muted">{t('nothing')}</div> : (
          <ul className="write__rows" aria-label={t('byKind')}>
            {byType.map((kind) => (
              <li key={kind.id}><div className="write__rowmain">{callTypeLabel(kind.id)}<div className="write__reason">${kind.usd.toFixed(2)} · {t('calls', { count: kind.calls })}</div></div></li>
            ))}
          </ul>
        )}
      </div>
    </details>
  )
}
