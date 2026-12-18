/**
 * Compare two kept projects: the first one's cases run against both designs in the tab (compiled, run in the worker, a pretend model),
 * and the view says which cases a change breaks or fixes. Nothing is sent anywhere and nothing is kept.
 */
import { useEffect, useMemo, useState } from 'react'
import { openProjectStore, type ProjectStore, type StoredProject } from './project-store'
import { compareResults, readKept, summarise, type CaseChange } from './compare'
import { compileAndRunCases, whyNotInThePage, type CompileOutcome } from './compile'

type Runner = (design: unknown, cases: { name: string; text: string }[]) => Promise<CompileOutcome>

export function CompareSurface({ store: given, run = compileAndRunCases }: { store?: ProjectStore; run?: Runner }) {
  const [store, setStore] = useState<ProjectStore | undefined>(given)
  const [rows, setRows] = useState<StoredProject[]>([])
  const [before, setBefore] = useState('')
  const [after, setAfter] = useState('')
  const [working, setWorking] = useState(false)
  const [problem, setProblem] = useState<string | undefined>()
  const [changes, setChanges] = useState<CaseChange[] | undefined>()
  useEffect(() => {
    if (given) return
    void openProjectStore().then(setStore)
  }, [given])
  useEffect(() => {
    if (store) void store.list().then(setRows)
  }, [store])
  const ready = useMemo(() => !!before && !!after && before !== after, [before, after])

  const compare = async (): Promise<void> => {
    if (!store) return
    setWorking(true)
    setProblem(undefined)
    setChanges(undefined)
    try {
      const [a, b] = await Promise.all([store.get(before), store.get(after)])
      if (!a || !b) return setProblem('One of the two projects is no longer kept here.')
      const [x, y] = [readKept(a), readKept(b)]
      if (!x.ok) return setProblem(`${before}: ${x.message}`)
      if (!y.ok) return setProblem(`${after}: ${y.message}`)
      if (x.kept.cases.length === 0) return setProblem(`${before} has no cases, so there is nothing to compare. Keep a project that has cases as the first one.`)
      const blocked = whyNotInThePage(x.kept.design) ?? whyNotInThePage(y.kept.design)
      if (blocked) return setProblem(blocked)
      const [ra, rb] = [await run(x.kept.design, x.kept.cases), await run(y.kept.design, x.kept.cases)]
      if (!ra.ok) return setProblem(`${before}: ${ra.message}`)
      if (!rb.ok) return setProblem(/cases cannot be used/.test(rb.message) ? `The cases of ${before} do not fit ${after}, so they cannot be run on it. Compare two versions of the same app. (${rb.message})` : `${after}: ${rb.message}`)
      setChanges(compareResults(ra.results, rb.results))
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e))
    } finally {
      setWorking(false)
    }
  }

  return (
    <section className="run" aria-label="Compare projects">
      <h1>Compare two versions</h1>
      <p className="run-note">Runs the first project's cases against both designs with a pretend model, so you see what a change does to them. No key, no network, nothing kept. A real model's answers vary, and this does not measure that.</p>
      {store && !store.persistent && <p role="alert">This browser blocks storage, so no projects are kept here to compare.</p>}
      {store?.persistent && rows.length < 2 && <p className="run-note">Keep two projects from the Run view ("Keep this project here"), then come back.</p>}
      {rows.length >= 2 && (
        <>
          <label>Before <select value={before} onChange={(e) => setBefore(e.target.value)}><option value="">Choose…</option>{rows.map((r) => <option key={r.name} value={r.name}>{r.name}</option>)}</select></label>{' '}
          <label>After <select value={after} onChange={(e) => setAfter(e.target.value)}><option value="">Choose…</option>{rows.map((r) => <option key={r.name} value={r.name}>{r.name}</option>)}</select></label>{' '}
          <button className="btn" disabled={!ready || working} onClick={() => void compare()}>{working ? 'Comparing…' : 'Compare'}</button>
        </>
      )}
      {problem && <p role="alert">{problem}</p>}
      {changes && (
        <section aria-label="Comparison">
          <p role="status">{summarise(changes)}</p>
          <ul className="ds-list">
            {changes.map((c) => (
              <li key={c.name}>
                {c.change === 'broke' ? 'now fails' : c.change === 'fixed' ? 'now passes' : 'unchanged'}: {c.name}
                {c.change === 'broke' && c.after.problems.map((p) => <div key={p}><small>{p}</small></div>)}
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  )
}
