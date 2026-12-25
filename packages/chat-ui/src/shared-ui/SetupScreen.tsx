import { PRIVACY_URL, TERMS_URL } from '@buildaharness/aielia'
import { ProxyNotice } from './ProxyNotice'

/**
 * The page a screen shows while it is being set up: its header, one card with what is asked for, and what is agreed to by using it.
 * `title` is what follows the brand name (the screen's name, or the app switcher).
 */
export function SetupScreen({ title, className, children }: { title: React.ReactNode; className?: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className={`write write--setup${className ? ` ${className}` : ''}`}>
      <header className="write__bar">
        <h1 className="write__title"><a className="brand-link" href="https://myaielia.com" target="_blank" rel="noopener noreferrer" title="Go to myaielia.com">Aielia</a> {title}</h1>
        <span className="write__badge" title="Early-stage alpha software — expect rough edges and breaking changes.">Alpha</span>
      </header>
      <main className="write__setup">
        <div className="write__setupcard">{children}</div>
        <div className="write__setupfoot">
          <ProxyNotice bare />
          <p>By using Aielia you agree to the <a href={TERMS_URL} target="_blank" rel="noreferrer">Terms</a> and acknowledge the <a href={PRIVACY_URL} target="_blank" rel="noreferrer">Privacy Policy</a>.</p>
        </div>
      </main>
    </div>
  )
}
