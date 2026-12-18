/**
 * Ask for a change to the design that is open: a request in plain words, a model proposes the changed design (checked by the design
 * validator and repaired from its own messages), and the difference from the current design is listed. Nothing is applied until the
 * person says so, and applying it keeps the previous design so it can be put back. The key is held for the tab only. Each request is up
 * to three model calls on the person's key.
 */
import { useMemo, useState } from 'react'
import { createModelClient, type ILLMClient } from '@buildaharness/runtime'
import { createSessionKeyHolder } from '@buildaharness/runtime/browser'
import { proposeDesign, type ArchitectResult } from '@buildaharness/project'
import partsFile from '@buildaharness/nodes/parts.json'
import { BACKENDS, exampleDesign, type Backend } from './BuildSurface'
import { KeyEntry } from './KeyEntry'
import { explainModelFailure } from './model-failure'

const SHOWN = 12

export function AskForChange({ design, onApply, makeClient }: { design: unknown; onApply: (design: unknown) => void; makeClient?: (backend: Backend, key: string) => ILLMClient }) {
  const keys = useMemo(() => createSessionKeyHolder(), [])
  const [request, setRequest] = useState('')
  const [backend, setBackend] = useState<Backend>('anthropic')
  const [held, setHeld] = useState(false)
  const [working, setWorking] = useState(false)
  const [result, setResult] = useState<ArchitectResult | undefined>()
  const [problem, setProblem] = useState<string | undefined>()

  const draft = (): void => {
    const apiKey = keys.get()
    if (!apiKey && !makeClient) return setProblem('Add your key first.')
    setWorking(true)
    setProblem(undefined)
    setResult(undefined)
    const client = makeClient ? makeClient(backend, apiKey ?? '') : createModelClient({ backend, apiKey, proxyUrl: '', authToken: '' }, { claudeCli: () => undefined })
    proposeDesign({ request, client, catalogue: partsFile as never, example: exampleDesign(), current: design })
      .then(setResult, (e: unknown) => setProblem(explainModelFailure(e)))
      .finally(() => setWorking(false))
  }

  return (
    <section aria-label="Ask for a change">
      <h3>Ask for a change</h3>
      <p className="ds-muted">Say what should be different. A model drafts the changed design and the design check tests it; you see what would change before anything is applied.</p>
      <label>Provider <select value={backend} onChange={(e) => setBackend(e.target.value as Backend)}>{BACKENDS.map((b) => <option key={b}>{b}</option>)}</select></label>
      <KeyEntry held={held} onUse={(k) => { keys.set(k); setHeld(true) }} onForget={() => { keys.clear(); setHeld(false) }} />
      <label>What should change?<textarea aria-label="What should change?" rows={3} value={request} onChange={(e) => setRequest(e.target.value)} /></label>
      <button className="btn" disabled={working || request.trim() === '' || (!held && !makeClient)} onClick={draft}>{working ? 'Drafting…' : 'Draft the change'}</button>
      {problem && <p role="alert">{problem}</p>}
      {result && !result.ok && <p role="alert">The draft did not pass the design check after {result.attempts} tries, so nothing was changed. Try asking in a different or simpler way.</p>}
      {result?.ok && (
        <div aria-label="Proposed change">
          {result.changes.length === 0 ? (
            <p>The draft is the same as the current design: nothing would change.</p>
          ) : (
            <>
              <p>{result.changes.length === 1 ? '1 difference' : `${result.changes.length} differences`} from the current design. It passed the design check{result.attempts > 1 ? ` after ${result.attempts} tries` : ' first time'}.</p>
              <ul>{result.changes.slice(0, SHOWN).map((c) => <li key={`${c.kind}:${c.path}`}>{c.kind === 'added' ? 'Adds' : c.kind === 'removed' ? 'Removes' : 'Changes'} <code>{c.path}</code></li>)}</ul>
              {result.changes.length > SHOWN && <p className="ds-muted">…and {result.changes.length - SHOWN} more.</p>}
            </>
          )}
          {result.leftOut.length > 0 && <><p>Left out, because the parts cannot do it:</p><ul>{result.leftOut.map((l) => <li key={l}>{l}</li>)}</ul></>}
          {result.changes.length > 0 && <button className="btn" onClick={() => { onApply(result.design); setResult(undefined); setRequest('') }}>Apply this change to the design</button>}
        </div>
      )}
    </section>
  )
}
