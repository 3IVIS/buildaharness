// The ready-made apps as cards: a name, one line of what the app does, and an Open button. Used on the start screen and at the top of the
// ready-made apps view, so a person picks an app by what it does, not from a row of links.
import type { RunTemplate } from './run-controller'

export function TemplateCards({ templates, currentId, onPick }: { templates: readonly RunTemplate[]; currentId?: string; onPick?: (id: string) => void }) {
  if (templates.length === 0) return null
  return (
    <ul className="cards" aria-label="Ready-made apps" style={{ listStyle: 'none', padding: 0 }}>
      {templates.map((t) => (
        <li key={t.id} className={t.id === currentId ? 'card card--current' : 'card'}>
          <p className="card__title">{t.title}</p>
          <p>{t.blurb ?? 'A ready-made app you can try here.'}</p>
          <a className={t.id === currentId ? 'btn btn--secondary' : 'btn'} href={`#run/${t.id}`} aria-label={`Open ${t.title}`} aria-current={t.id === currentId ? 'page' : undefined} onClick={() => onPick?.(t.id)}>{t.id === currentId ? 'Open (this one)' : 'Open'}</a>
        </li>
      ))}
    </ul>
  )
}
