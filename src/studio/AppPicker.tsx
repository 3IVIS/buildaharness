// The sample apps as a popup over the canvas: pick one and it is on the canvas. Nothing is asked of the person here (no model, no documents);
// what an app needs before it can run is shown above the canvas and set up in the app's own popup.
import { handOffDesign } from './handoff'
import { chooseApp, currentApp } from './current-app'
import { shippedTemplates } from './templates'
import { useSyncExternalStore } from 'react'

export function AppPicker() {
  const templates = shippedTemplates().filter((t) => t.project)
  const now = useSyncExternalStore(currentApp.subscribe, currentApp.get)
  if (templates.length === 0) return <section className="run"><p>No sample apps were built into this copy of the Studio.</p></section>
  return (
    <section className="run" aria-label="Sample apps">
      <p className="run-note">Pick one to see it on the canvas. You can change it there, and nothing needs setting up until you run it.</p>
      <ul className="cards" aria-label="Sample apps" style={{ listStyle: 'none', padding: 0 }}>
        {templates.map((t) => {
          const here = t.id === now
          return (
            <li key={t.id} className={here ? 'card card--current' : 'card'}>
              <p className="card__title">{t.title}</p>
              <p>{t.blurb ?? 'A sample app you can look at and change here.'}</p>
              <a className={here ? 'btn btn--secondary' : 'btn'} href="#start" aria-label={here ? `${t.title} is on the canvas` : `Show ${t.title} on the canvas`}
                onClick={() => { if (here) return; chooseApp(t.id); handOffDesign(t.project!.design, undefined, t.project!.cases) }}>{here ? 'On the canvas' : 'Show on the canvas'}</a>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
