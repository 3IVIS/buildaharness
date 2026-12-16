/**
 * Describe an app: a request in plain words becomes a design proposal, checked by the design validator and repaired from its own
 * messages. The proposal is shown (what it can do, what it asks first, its parts) and only opened in the design view when the person
 * says so; nothing is applied or run by itself. The key is held for the tab only and goes to the provider the person chose, and
 * nowhere else. Each proposal is up to three model calls on the person's key.
 */
import { useMemo, useState } from 'react'
import { createModelClient, type ILLMClient } from '@buildaharness/runtime'
import { createSessionKeyHolder } from '@buildaharness/runtime/browser'
import { appManifest, plainSummary, proposeDesign, type ArchitectResult } from '@buildaharness/project'
import partsFile from '@buildaharness/nodes/parts.json'
import { handOffDesign } from './handoff'

const BACKENDS = ['anthropic', 'openai', 'openrouter', 'deepseek'] as const
type Backend = (typeof BACKENDS)[number]

export function BuildSurface({ makeClient }: { makeClient?: (backend: Backend, key: string) => ILLMClient }) {
  const keys = useMemo(() => createSessionKeyHolder(), [])
  const [request, setRequest] = useState('')
  const [backend, setBackend] = useState<Backend>('anthropic')
  const [key, setKey] = useState('')
  const [held, setHeld] = useState(false)
  const [working, setWorking] = useState(false)
  const [result, setResult] = useState<ArchitectResult | undefined>()
  const [problem, setProblem] = useState<string | undefined>()

  const propose = (): void => {
    const apiKey = keys.get()
    if (!apiKey && !makeClient) return setProblem('Add your key first.')
    setWorking(true)
    setProblem(undefined)
    setResult(undefined)
    const client = makeClient ? makeClient(backend, apiKey ?? '') : createModelClient({ backend, apiKey, proxyUrl: '', authToken: '' }, { claudeCli: () => undefined })
    proposeDesign({ request, client, catalogue: partsFile as never })
      .then(setResult, (e: unknown) => setProblem(`The model could not be reached: ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => setWorking(false))
  }

  const summary = result?.ok ? plainSummary(appManifest(result.design, partsFile as never)) : undefined
  return (
    <main className="run" aria-label="Describe an app">
      <h1>Describe an app</h1>
      <p className="run-note">Say what you want in your own words. A model drafts a design, the design checker tests it, and you review it before anything is kept. It uses your key, for up to three model calls per draft, and it never runs or changes anything by itself.</p>

      <section aria-label="Model">
        <h2>Model</h2>
        <label>Provider{' '}<select value={backend} onChange={(e) => setBackend(e.target.value as Backend)}>{BACKENDS.map((b) => <option key={b}>{b}</option>)}</select></label>{' '}
        <label>Key{' '}<input type="password" autoComplete="off" value={key} placeholder={held ? 'held for this tab' : 'your API key'} onChange={(e) => setKey(e.target.value)} /></label>{' '}
        <button className="btn" disabled={!key} onClick={() => { keys.set(key); setKey(''); setHeld(true) }}>Use for this tab</button>
        {held && <button className="btn" onClick={() => { keys.clear(); setHeld(false) }}>Forget the key</button>}
        <p className="run-note">The key stays in this tab until you close it. It is sent to the provider you chose and nowhere else.</p>
      </section>

      <section aria-label="Request">
        <h2>What should it do?</h2>
        <textarea aria-label="What should it do?" rows={5} style={{ width: '100%' }} value={request} onChange={(e) => setRequest(e.target.value)} />
        <button className="btn" disabled={working || request.trim() === '' || (!held && !makeClient)} onClick={propose}>{working ? 'Drafting…' : 'Draft a design'}</button>
      </section>

      {problem && <p role="alert" className="run-bad">{problem}</p>}
      {result && !result.ok && (
        <section aria-label="Not a valid design">
          <h2>The draft did not pass the check</h2>
          <p>After {result.attempts} tries these problems remained. Nothing was kept. Try describing it differently or more simply.</p>
          <ul>{result.issues.map((i) => <li key={`${i.path}:${i.message}`} className="run-bad">{i.path}: {i.message}</li>)}</ul>
        </section>
      )}
      {result?.ok && summary && (
        <section aria-label="Proposed design">
          <h2>Proposed: {result.design.identity.name}</h2>
          <p className="run-note">It passed the design check{result.attempts > 1 ? ` after ${result.attempts} tries` : ' first time'}. Whether it is what you meant is for you to judge.</p>
          <h3>It can</h3><ul>{summary.canDo.map((l) => <li key={l}>{l}</li>)}</ul>
          {summary.asksFirst.length > 0 && <><h3>It asks you first</h3><ul>{summary.asksFirst.map((l) => <li key={l}>{l}</li>)}</ul></>}
          <h3>What leaves this machine</h3><ul>{summary.sends.map((l) => <li key={l}>{l}</li>)}</ul>
          <button className="btn" onClick={() => { if (handOffDesign(result.design)) window.location.hash = '#design' }}>Open in the design view to review and edit</button>
        </section>
      )}
    </main>
  )
}
