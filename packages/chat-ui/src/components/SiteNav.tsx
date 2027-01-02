import { isTauri } from '@tauri-apps/api/core'
import { useButtonMenu } from '../shared-ui/menu'
import { t } from '../messages/site-nav'
import './site-nav.css'

const SITE = 'https://myaielia.com'
const menu = (): { href: string; label: string }[] => [
  { href: `${SITE}/how-it-works`, label: t('howItWorks') },
  { href: `${SITE}/try`, label: t('tryIt') },
  { href: `${SITE}/install`, label: t('install') },
  { href: `${SITE}/harness-comparison`, label: t('comparison') },
  { href: `${SITE}/harness-architecture`, label: t('architecture') },
  { href: 'https://buildaharness.com', label: t('forDevelopers') },
  { href: 'https://github.com/3IVIS/buildaharness/discussions', label: t('sendFeedback') },
  { href: 'https://github.com/3IVIS/buildaharness', label: 'GitHub ↗' },
  { href: `${SITE}/terms.html`, label: t('terms') },
  { href: `${SITE}/privacy.html`, label: t('privacy') },
  { href: `${SITE}/impressum.html`, label: 'Impressum' },
]

/** The website's collapsed top-right menu (the ⋯ button and the full-site list), shown on the web pages only; the desktop app has no website around it. */
export function SiteNav(): React.JSX.Element | null {
  const { open, setOpen, box, onKeyDown } = useButtonMenu()
  if (isTauri()) return null
  return (
    <div className="site-nav" ref={box} onKeyDown={onKeyDown}>
      <div className="site-nav__full">
        <button type="button" className="site-nav__toggle" aria-label={t('open')} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg>
        </button>
        {open && (
          <nav className="site-nav__menu" aria-label={t('full')} onClick={() => setOpen(false)}>
            {menu().map((l) => <a key={l.href} href={l.href}>{l.label}</a>)}
          </nav>
        )}
      </div>
    </div>
  )
}
