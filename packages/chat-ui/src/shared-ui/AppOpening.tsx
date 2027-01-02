import { t } from '../messages/shared-more'
import './app-opening.css'

/**
 * What an app shows while it is being opened: the outline of the screen that is coming (rail, list, reading pane) with one line saying
 * what is going on, instead of a sentence on an empty page.
 */
export function AppOpening({ status, onBack, children }: { status: string; onBack?: () => void; /** Said under the status: a notice, a problem. */ children?: React.ReactNode }): React.JSX.Element {
  return (
    <div className="app-opening">
      <div className="app-opening__bar">{onBack && <button type="button" onClick={onBack}>{t('backToChat')}</button>}</div>
      <div className="app-opening__body">
        <div className="app-opening__rail" aria-hidden="true">{[0, 1, 2, 3].map((i) => <span key={i} className="app-opening__dot" />)}</div>
        <div className="app-opening__list">
          <p className="app-opening__status" role="status"><span className="app-opening__spinner" aria-hidden="true" />{status}</p>
          {children}
          <div aria-hidden="true">
            {[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="app-opening__row"><span className="app-opening__line" /><span className="app-opening__line" /></div>)}
          </div>
        </div>
        <div className="app-opening__page" aria-hidden="true">{[0, 1, 2, 3, 4].map((i) => <span key={i} className="app-opening__line" />)}</div>
      </div>
    </div>
  )
}
