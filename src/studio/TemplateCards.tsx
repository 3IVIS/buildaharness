// The ready-made apps as cards: a name, one line of what the app does, and an Open button. Used on the start screen and at the top of the
// ready-made apps view, so a person picks an app by what it does, not from a row of links.
import type { RunTemplate } from '../app-screen/run-controller'

/** Brings the app's own heading into view and moves the cursor there, so a click on a card visibly does something. */
export function showApp(): void {
  window.setTimeout(() => {
    const heading = document.getElementById('run-app-title')
    heading?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
    heading?.focus({ preventScroll: true })
  }, 60)
}

export function TemplateCards({ templates, currentId, onPick, scrollToApp = false }: { templates: readonly RunTemplate[]; currentId?: string; onPick?: (id: string) => void; /** On the ready-made apps page the app is below the cards: a click takes you to it. */ scrollToApp?: boolean }) {
  if (templates.length === 0) return null
  return (
    <ul className="cards" aria-label="Ready-made apps" style={{ listStyle: 'none', padding: 0 }}>
      {templates.map((t) => (
        <li key={t.id} className={t.id === currentId ? 'card card--current' : 'card'}>
          <p className="card__title">{t.title}</p>
          <p>{t.blurb ?? 'A ready-made app you can try here.'}</p>
          <a className={t.id === currentId ? 'btn btn--secondary' : 'btn'} href={`#run/${t.id}`} aria-label={`Open ${t.title}`} aria-current={t.id === currentId ? 'page' : undefined} onClick={(e) => { onPick?.(t.id); if (t.id === currentId) e.preventDefault(); if (scrollToApp) showApp() }}>{t.id === currentId ? 'Go to this app' : 'Open'}</a>
        </li>
      ))}
    </ul>
  )
}
