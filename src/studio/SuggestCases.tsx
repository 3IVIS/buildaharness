/**
 * Suggest cases for a design: a model proposes scenarios (files, scripted answers, steps), the design is run on each in the tab with a
 * pretend model, and what it did is written out in plain words. The person picks the ones to keep; a kept case records what the design
 * does now (it catches a later change; whether today's behaviour is right is for the person to say). The key is held for the tab only
 * and goes to the provider the person chose, and nowhere else. Each suggestion is up to three model calls on the person's key.
 */
import { useMemo, useState } from 'react'
import { createModelClient, type ILLMClient } from '@buildaharness/runtime'
import { createSessionKeyHolder } from '@buildaharness/runtime/browser'
import { describeObserved, proposeCases, recordExpectations, type CaseText } from '@buildaharness/project'
import partsFile from '@buildaharness/nodes/parts.json'
import { BACKENDS, type Backend } from './BuildSurface'
import { compileAndObserveCases, whyNotInThePage } from './compile'
import { shippedTemplates } from './templates'

interface Suggestion {
  name: string
  recorded?: string
  lines: string[]
  problem?: string
  keep: boolean
}

/** Cases of the design when it has some, else a small shipped app's, to show the model the format. */
function examplesFor(cases: readonly CaseText[]): CaseText[] {
  if (cases.length > 0) return cases.slice(0, 2)
  const t = shippedTemplates().find((x) => x.id === 'note-check' && x.project?.cases.length)
  return t?.project?.cases.slice(0, 2) ?? []
}

/** The generator's own check of the cases against the design: the problems, empty when it can use them. */
async function checkAgainst(design: unknown, cases: readonly CaseText[]): Promise<string[]> {
  const { generateProject, GeneratorError } = await import('@buildaharness/app-generator/browser')
  try {
    generateProject(design, { catalogue: partsFile as never, cases: [...cases], target: 'browser' })
    return []
  } catch (e) {
    return e instanceof GeneratorError ? e.issues.map((i) => `${i.path}: ${i.message}`) : [e instanceof Error ? e.message : String(e)]
  }
}

export function SuggestCases({ design, cases, valid, onAdd, makeClient }: { design: unknown; cases: readonly CaseText[]; valid: boolean; onAdd?: (added: CaseText[]) => void; makeClient?: (backend: Backend, key: string) => ILLMClient }) {
  const keys = useMemo(() => createSessionKeyHolder(), [])
  const [backend, setBackend] = useState<Backend>('anthropic')
  const [key, setKey] = useState('')
  const [held, setHeld] = useState(false)
  const [working, setWorking] = useState(false)
  const [problem, setProblem] = useState<string | undefined>()
  const [found, setFound] = useState<Suggestion[] | undefined>()
  const [focus, setFocus] = useState('')
  const blocked = !valid ? 'Fix the problems in the design first.' : whyNotInThePage(design)
  const examples = examplesFor(cases)

  const suggest = async (): Promise<void> => {
    const apiKey = keys.get()
    if (!apiKey && !makeClient) return setProblem('Add your key first.')
    setWorking(true)
    setProblem(undefined)
    setFound(undefined)
    try {
      const client = makeClient ? makeClient(backend, apiKey ?? '') : createModelClient({ backend, apiKey, proxyUrl: '', authToken: '' }, { claudeCli: () => undefined })
      const proposed = await proposeCases({ design, client, examples, existing: cases.map((c) => c.name), ...(focus.trim() ? { focus: focus.trim().slice(0, 300) } : {}), check: (made) => checkAgainst(design, made) })
      if (!proposed.ok) return setProblem(`No usable scenarios after ${proposed.attempts} tries. Still wrong: ${proposed.issues.slice(0, 3).join('; ')}`)
      const seen = await compileAndObserveCases(design, proposed.cases)
      if (!seen.ok) return setProblem(seen.message)
      setFound(
        proposed.cases.map((c, i): Suggestion => {
          const o = seen.observations[i]
          return o?.ok ? { name: c.name, recorded: recordExpectations(c.text, o.observed), lines: describeObserved(o.observed), keep: true } : { name: c.name, lines: [], problem: o?.problem ?? 'It did not run.', keep: false }
        }),
      )
    } catch (e) {
      setProblem(`The model could not be reached: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setWorking(false)
    }
  }

  const chosen = (found ?? []).filter((s) => s.keep && s.recorded)
  return (
    <section aria-label="Suggest cases">
      <h3>Suggest cases</h3>
      <p className="ds-muted">A model proposes scenarios; the design is run on each here, with a pretend model, and you see what it did. A case you keep records what the design does now: it catches a later change, and only you can say whether today's behaviour is right. {examples.length === 0 && 'There is no example case to show the format, so none can be suggested.'}</p>
      {!makeClient && (
        <div>
          <label>Provider <select value={backend} onChange={(e) => setBackend(e.target.value as Backend)}>{BACKENDS.map((b) => <option key={b}>{b}</option>)}</select></label>{' '}
          <label>Key <input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} /></label>{' '}
          <button className="btn" onClick={() => { keys.set(key); setKey(''); setHeld(true) }}>Use for this tab</button>
          {held && <span role="status"> Key held for this tab only.</span>}
        </div>
      )}
      <label>What to probe (optional) <input type="text" maxLength={300} value={focus} onChange={(e) => setFocus(e.target.value)} placeholder="for example: an empty folder, a very long document" /></label>{' '}
      <button className="btn" disabled={working || !!blocked || examples.length === 0} onClick={() => void suggest()}>{working ? 'Working…' : 'Suggest 3 cases'}</button>
      {blocked && <p className="ds-muted">{blocked}</p>}
      {problem && <p role="alert">{problem}</p>}
      {found && (
        <>
          <ul className="ds-list">
            {found.map((s, i) => (
              <li key={s.name}>
                <label><input type="checkbox" checked={s.keep} disabled={!s.recorded} onChange={(e) => setFound(found.map((x, j) => (j === i ? { ...x, keep: e.target.checked } : x)))} /> {s.name}</label>
                {s.problem ? <div><small>{s.problem}</small></div> : s.lines.map((l) => <div key={l}><small>{l}</small></div>)}
              </li>
            ))}
          </ul>
          <button className="btn" disabled={chosen.length === 0 || !onAdd} onClick={() => { onAdd?.(chosen.map((s) => ({ name: s.name, text: s.recorded! }))); setFound(undefined) }}>Add {chosen.length} to this design's cases</button>
        </>
      )}
    </section>
  )
}
