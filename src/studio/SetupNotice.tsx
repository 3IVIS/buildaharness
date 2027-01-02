// One line above the canvas saying what the app on it still needs before it can run (only what blocks a run: the model key, the documents).
// It shows nothing when nothing blocks, and nothing for an app that is not a ready-made one. It never stops anyone looking at the flow.
import { useEffect, useSyncExternalStore } from 'react'
import { currentApp, sharedController } from './current-app'
import { shippedTemplates } from './templates'
import type { RunTemplate } from '../app-screen/run-controller'

export function SetupNotice({ templates }: { templates?: readonly RunTemplate[] } = {}) {
  const id = useSyncExternalStore(currentApp.subscribe, currentApp.get)
  const template = id ? (templates ?? shippedTemplates()).find((t) => t.id === id) : undefined
  if (!template) return null
  return <Needs template={template} />
}

function Needs({ template }: { template: RunTemplate }) {
  const c = sharedController(template)
  useEffect(() => void c.init(), [c])
  const state = useSyncExternalStore(c.subscribe, c.state)
  if (state.phase === 'loading') return null
  const m = template.manifest
  const noKey = m.settings.some((s) => s.role === 'model_backend') && !state.keyPresent
  const noDocs = m.folders.length > 0 && state.documents.length === 0
  const missing = [...(noKey ? ['a model key'] : []), ...(noDocs ? ['documents'] : [])]
  if (missing.length === 0) return null
  return (
    <p className="home-notice" role="status" aria-label="Not set up yet">
      <span>Not set up yet: {missing.join(' and ')}. You can look around the flow without {missing.length > 1 ? 'them' : 'it'}.</span>{' '}
      {noKey && !noDocs ? <a href="#key">Add your key</a> : <a href="#run">Set up {template.title}</a>}
    </p>
  )
}
