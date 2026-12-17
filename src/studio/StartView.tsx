// The start screen: three things a person comes to do, in plain words, and the ready-made apps below. Nothing is asked or run here.
import { useMemo } from 'react'
import { shippedTemplates } from './templates'
import { TemplateCards } from './TemplateCards'

const TASKS = [
  { id: 'build', title: 'Build', text: 'Describe the app you want in your own words and get a draft to check.', hash: '#build', action: 'Describe an app' },
  { id: 'design', title: 'Design', text: 'Choose the steps yourself, with the checker beside you.', hash: '#design', action: 'Start designing' },
  { id: 'import', title: 'Import', text: 'Put limits in front of an agent you already use: what it may do, what needs your yes, and how much it may spend.', hash: '#import', action: 'Add limits' },
]

export function StartView() {
  const templates = useMemo(() => shippedTemplates(), [])
  return (
    <main aria-label="Start">
      <p className="eyebrow">buildaharness Studio</p>
      <h1>What do you want to do?</h1>
      <p className="lead">Build AI apps that ask before they change anything, keep to a spending limit, and show you what they did. It runs in this tab, and your key stays in this tab.</p>
      <ul className="cards" aria-label="What to do" style={{ listStyle: 'none', padding: 0 }}>
        {TASKS.map((t) => (
          <li key={t.id} className="card">
            <h2>{t.title}</h2>
            <p>{t.text}</p>
            <a className="btn" href={t.hash} aria-label={`${t.title}: ${t.action}`}>{t.action}</a>
          </li>
        ))}
      </ul>
      {templates.length > 0 && (
        <>
          <h2>Or try a ready-made app</h2>
          <p className="ds-muted">Each one runs here with a pretend model first, so you can see how it behaves before you use your own key.</p>
          <TemplateCards templates={templates} />
        </>
      )}
    </main>
  )
}
