/**
 * Run the cases on the design as it is now: the design is compiled in the tab (esbuild-wasm) and its cases run against a scripted model.
 * The result says which cases pass and why the others do not, so an edit to the design is seen by what it does to a set of scenarios.
 */
import { useState } from 'react'
import { compileAndRunCases, whyNotInThePage, type CompileOutcome } from './compile'
import { SuggestCases } from './SuggestCases'
import { failuresByAction } from './case-actions'
import type { ILLMClient } from '@buildaharness/runtime'
import type { Backend } from './BuildSurface'

export function CasesPanel({ design, cases, valid, onAdd, makeClient, onFailures }: { design: unknown; cases: { name: string; text: string }[]; valid: boolean; onAdd?: (added: { name: string; text: string }[]) => void; makeClient?: (backend: Backend, key: string) => ILLMClient; /** Told after each run which actions have failing cases (empty when all pass). */ onFailures?: (byAction: Record<string, string[]>) => void }) {
  const [outcome, setOutcome] = useState<CompileOutcome | undefined>()
  const [running, setRunning] = useState(false)
  const blocked = !valid ? 'Fix the problems in the design first.' : cases.length === 0 ? 'This design came without cases. Open it from a template or a project that has cases.' : whyNotInThePage(design)
  const run = (): void => {
    setRunning(true)
    compileAndRunCases(design, cases).then((o) => { setOutcome(o); onFailures?.(o.ok ? failuresByAction(cases, o.results) : {}) }).finally(() => setRunning(false))
  }
  const failed = outcome?.ok ? outcome.results.filter((r) => !r.ok).length : 0
  return (
    <section aria-label="Cases">
      <h2>Cases</h2>
      <p className="ds-muted">Runs the design's cases here, with a pretend model: no key, no network, nothing kept.</p>
      <button className="btn" disabled={running || !!blocked} onClick={run}>{running ? 'Compiling…' : `Run the cases on this design (${cases.length})`}</button>
      {blocked && <p className="ds-muted">{blocked}</p>}
      {outcome && !outcome.ok && <p role="alert">{outcome.message}</p>}
      {outcome?.ok && (
        <>
          <p role="status">{failed === 0 ? `All ${outcome.results.length} cases pass.` : `${failed} of ${outcome.results.length} cases fail.`} <small>({outcome.ms.bundle ?? 0} ms to compile)</small></p>
          {failed > 0 && (outcome.yours?.length ?? 0) > 0 && <p className="ds-muted">This design leaves {outcome.yours!.join(', ')} for a person to write; here they are stand-ins, so a case that needs them can fail for that reason.</p>}
          <ul className="ds-list">{outcome.results.map((r) => <li key={r.name}>{r.ok ? 'passes' : 'fails'}: {r.name}{r.problems.map((p) => <div key={p}><small>{p}</small></div>)}</li>)}</ul>
        </>
      )}
      <SuggestCases design={design} cases={cases} valid={valid} onAdd={onAdd} makeClient={makeClient} />
    </section>
  )
}
