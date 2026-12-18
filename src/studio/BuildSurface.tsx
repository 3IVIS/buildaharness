/**
 * Describe an app: a request in plain words becomes a design proposal, checked by the design validator and repaired from its own
 * messages. The proposal is shown (what it can do, what it asks first, its parts) and only opened in the design view when the person
 * says so; nothing is applied or run by itself. The key is held for the tab only and goes to the provider the person chose, and
 * nowhere else. Each proposal is up to three model calls on the person's key.
 */
import { useMemo, useState } from 'react'
import { createModelClient, type ILLMClient } from '@buildaharness/runtime'
import { createSessionKeyHolder } from '@buildaharness/runtime/browser'
import { appManifest, describeSafetyLevel, DEFAULT_SAFETY_LEVEL, planSafetyLevel, plainSummary, proposeDesign, SAFETY_LEVEL_IDS, type ArchitectResult, type SafetyLevel } from '@buildaharness/project'
import partsFile from '@buildaharness/nodes/parts.json'
import { handOffDesign } from './handoff'
import { KeyEntry } from './KeyEntry'
import { AppMapView } from './AppMapView'
import { buildAppMap, type PartSummary } from './app-map'
import { whatCouldGoWrong } from './risks'
import { explainModelFailure } from './model-failure'
import { shippedTemplates } from './templates'

/** A small shipped design shown to the model as the shape to follow. A real model asked without one rarely gets the format right (checked live, 2026-12-18). */
export const exampleDesign = (): unknown => {
  const all = shippedTemplates().filter((t) => t.project)
  return (all.find((t) => t.id === 'note-check') ?? all[0])?.project?.design
}

/** The parts catalogue, reduced to what the map needs to describe a step. */
const partSummaries = (): PartSummary[] => (partsFile as unknown as { parts: { id: string; description?: string; modelCalls?: string; approval?: string }[] }).parts.map((p) => ({ id: p.id, description: p.description ?? '', modelCalls: p.modelCalls ?? '0', approval: p.approval ?? 'none' }))

export const BACKENDS = ['anthropic', 'openai', 'openrouter', 'deepseek'] as const
export type Backend = (typeof BACKENDS)[number]

export function BuildSurface({ makeClient }: { makeClient?: (backend: Backend, key: string) => ILLMClient }) {
  const keys = useMemo(() => createSessionKeyHolder(), [])
  const [request, setRequest] = useState('')
  const [backend, setBackend] = useState<Backend>('anthropic')
  const [held, setHeld] = useState(false)
  const [working, setWorking] = useState(false)
  const [result, setResult] = useState<ArchitectResult | undefined>()
  const [problem, setProblem] = useState<string | undefined>()
  const [level, setLevel] = useState<SafetyLevel>(DEFAULT_SAFETY_LEVEL)
  const [riskOk, setRiskOk] = useState(false)

  const propose = (): void => {
    const apiKey = keys.get()
    if (!apiKey && !makeClient) return setProblem('Add your key first.')
    setWorking(true)
    setProblem(undefined)
    setResult(undefined)
    const client = makeClient ? makeClient(backend, apiKey ?? '') : createModelClient({ backend, apiKey, proxyUrl: '', authToken: '' }, { claudeCli: () => undefined })
    proposeDesign({ request, client, catalogue: partsFile as never, example: exampleDesign() })
      .then(setResult, (e: unknown) => setProblem(explainModelFailure(e)))
      .finally(() => setWorking(false))
  }

  const plan = result?.ok ? planSafetyLevel(result.design, level) : undefined
  const described = describeSafetyLevel(level)
  const summary = result?.ok ? plainSummary(appManifest(result.design, partsFile as never)) : undefined
  const drawn = useMemo(() => (result?.ok ? buildAppMap(result.design as never, partSummaries(), whatCouldGoWrong(result.design, partsFile as never)) : undefined), [result])
  return (
    <main className="run" aria-label="Describe an app">
      <h1>Describe an app</h1>
      <p className="run-note">Say what you want in your own words. A model drafts a design, the design checker tests it, and you review it before anything is kept. It uses your key, for up to three model calls per draft, and it never runs or changes anything by itself.</p>

      <section aria-label="Model">
        <h2>Model</h2>
        <label>Provider{' '}<select value={backend} onChange={(e) => setBackend(e.target.value as Backend)}>{BACKENDS.map((b) => <option key={b}>{b}</option>)}</select></label>{' '}
        <KeyEntry held={held} onUse={(k) => { keys.set(k); setHeld(true) }} onForget={() => { keys.clear(); setHeld(false) }} />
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
          {drawn && <div aria-label="The draft as a map"><AppMapView map={drawn} /></div>}
          {result.leftOut.length > 0 && <><h3>Left out, because the parts cannot do it</h3><ul>{result.leftOut.map((l) => <li key={l}>{l}</li>)}</ul></>}
          <h3>It can</h3><ul>{summary.canDo.map((l) => <li key={l}>{l}</li>)}</ul>
          {summary.asksFirst.length > 0 && <><h3>It asks you first</h3><ul>{summary.asksFirst.map((l) => <li key={l}>{l}</li>)}</ul></>}
          <h3>What leaves this machine</h3><ul>{summary.sends.map((l) => <li key={l}>{l}</li>)}</ul>
          <h3>How careful should it be?</h3>
          <label>Safety level{' '}<select aria-label="Safety level" value={level} onChange={(e) => { setLevel(e.target.value as SafetyLevel); setRiskOk(false) }}>{SAFETY_LEVEL_IDS.map((l) => <option key={l} value={l}>{describeSafetyLevel(l).label}</option>)}</select></label>
          <p>{described.summary}</p>
          <ul>{described.details.map((d) => <li key={d}>{d}</li>)}</ul>
          {described.optIn && <><ul>{described.risks.map((r) => <li key={r} className="run-warn">{r}</li>)}</ul><label><input type="checkbox" checked={riskOk} onChange={(e) => setRiskOk(e.target.checked)} /> I understand and choose this</label></>}
          {plan && plan.changes.length > 0 && <><p>This level changes the draft like this:</p><ul>{plan.changes.map((c) => <li key={c.path}>{c.text}</li>)}</ul></>}
          <button className="btn" disabled={described.optIn && !riskOk} onClick={() => { if (handOffDesign(plan?.design ?? result.design)) window.location.hash = '#design' }}>Open in the design view to review and edit</button>
        </section>
      )}
    </main>
  )
}
