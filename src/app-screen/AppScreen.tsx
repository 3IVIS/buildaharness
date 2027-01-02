// The screen of a shared app, for someone who has never seen the Studio: what the app does and what could go wrong, then three
// steps (connect a model, add files, run). Names and answers from the design and the model are shown as plain text only.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { exchangeOpenRouterCode, readOpenRouterReturn, startOpenRouterConnect, type OpenRouterPending } from '@buildaharness/runtime'
import { cleanApiKey, createSessionKeyHolder } from '@buildaharness/runtime/browser'
import { createRunController, type RunController, type RunTemplate } from './run-controller'
import { CEILING, checkKeyLimit, type KeyVerdict, type LimitedProvider } from './key-limit'
import type { SharedApp } from './shared-app'
import './app-screen.css'

const NAMES: Record<LimitedProvider, string> = { openrouter: 'OpenRouter', deepseek: 'DeepSeek' }
const PENDING = 'bah.app.openrouter'

const words = (name: string): string => {
  const spaced = name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').toLowerCase()
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}
const money = (n: number, currency: 'USD' | 'CNY' = 'USD'): string => (currency === 'USD' ? `$${n.toFixed(n < 0.1 ? 4 : 2)}` : `${n.toFixed(2)} CNY`)

export interface AppScreenProps {
  app: SharedApp
  /** Tests and previews: the controller to use instead of one on the browser's storage. */
  controller?: (template: RunTemplate) => RunController
  fetchImpl?: typeof fetch
}

export function AppScreen({ app, controller, fetchImpl }: AppScreenProps) {
  const { template, design } = app
  const c = useMemo(() => (controller ? controller(template) : createRunController(template, { keys: createSessionKeyHolder() })), [template, controller])
  const state = useSyncExternalStore(c.subscribe, c.state)
  const providers = (template.manifest.settings.find((s) => s.role === 'model_backend')?.choices ?? []) as LimitedProvider[]
  const capKey = template.manifest.settings.find((s) => s.role === 'spend_cap')?.key
  const backendKey = template.manifest.settings.find((s) => s.role === 'model_backend')?.key
  const provider = ((backendKey && state.values[backendKey]) || providers[0]) as LimitedProvider

  const [typed, setTyped] = useState('')
  const [key, setKey] = useState<{ checking?: boolean; verdict?: KeyVerdict; problem?: string }>({})
  const [summary, setSummary] = useState<{ action: string; lines: string[]; bad?: boolean }>()
  const [answers, setAnswers] = useState<[string, Record<string, unknown>][]>([])
  const held = useRef('')
  const returned = useRef(false)

  useEffect(() => { void c.init() }, [c])

  const use = async (p: LimitedProvider, value: string): Promise<void> => {
    const cleaned = cleanApiKey(value)
    if (!cleaned) return
    setKey({ checking: true })
    const verdict = await checkKeyLimit(p, cleaned, fetchImpl)
    if (!verdict.ok) {
      held.current = ''
      await c.clearKey()
      return setKey({ problem: verdict.message })
    }
    held.current = cleaned
    setTyped('')
    if (backendKey) await c.setValue(backendKey, p)
    await c.setKey(cleaned)
    setKey({ verdict })
  }

  // coming back from OpenRouter with a code: take it out of the address at once, then exchange it
  useEffect(() => {
    if (returned.current) return
    returned.current = true
    const callbackUrl = `${location.origin}${location.pathname}`
    const stored = sessionStorage.getItem(PENDING)
    const { result, query } = readOpenRouterReturn({ callbackUrl, query: location.search }, stored ? (JSON.parse(stored) as OpenRouterPending) : undefined)
    if (result.kind === 'none') return
    sessionStorage.removeItem(PENDING)
    history.replaceState(null, '', `${location.pathname}${query}${location.hash}`)
    if (result.kind === 'failed') return setKey({ problem: result.message })
    setKey({ checking: true })
    void exchangeOpenRouterCode(result.code, result.verifier, fetchImpl ? { fetchImpl } : {})
      .then((k) => use('openrouter', k))
      .catch((e: unknown) => setKey({ problem: e instanceof Error ? e.message : String(e) }))
    // runs once, on arrival
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const connect = async (): Promise<void> => {
    const { url, pending } = await startOpenRouterConnect({ callbackUrl: `${location.origin}${location.pathname}`, limitUsd: CEILING.USD, keyLabel: template.title })
    sessionStorage.setItem(PENDING, JSON.stringify(pending))
    location.assign(url)
  }

  const run = async (action: string): Promise<void> => {
    setSummary(undefined)
    // the balance may have changed since the key was checked
    if (held.current) {
      const verdict = await checkKeyLimit(provider, held.current, fetchImpl)
      if (!verdict.ok) {
        held.current = ''
        await c.clearKey()
        return setKey({ problem: verdict.message })
      }
      setKey({ verdict })
    }
    const outcome = await c.start(action)
    await show(action, outcome)
  }

  const show = async (action: string, outcome: Awaited<ReturnType<RunController['start']>> | undefined): Promise<void> => {
    if (!outcome) return
    if (outcome.status === 'failed') return setSummary({ action, lines: [outcome.message], bad: true })
    if (outcome.status !== 'done') return setSummary({ action, lines: ['Stopped.'], bad: true })
    const r = outcome.result as Record<string, unknown>
    const count = (k: string): number => (Array.isArray(r[k]) ? (r[k] as unknown[]).length : 0)
    const lines: string[] = []
    const say = (n: number, text: string): void => { if (n > 0) lines.push(`${n} ${n === 1 ? text.replace('files', 'file') : text}`) }
    say(count('written'), 'looked at now')
    say(count('alreadyDone'), 'already looked at')
    say(count('documents'), 'files found')
    say(count('moved'), 'files moved')
    say(count('restored'), 'files put back')
    say(count('unanswered') + count('failed') + count('notAsked'), 'not answered (run again to retry)')
    say(count('notJudged') + count('skippedPaths'), 'left out')
    if (r.declined) lines.push('Nothing was changed.')
    if (r.staged === false && typeof r.reason === 'string') lines.push(r.reason)
    if (r.staged === true) lines.push('Waiting for your approval below.')
    setSummary({ action, lines: lines.length ? lines : ['Done.'] })
    setAnswers(Object.entries(groupByRecord(await app.records(), design)))
  }

  const decide = async (id: string, choice: 'approve' | 'decline'): Promise<void> => {
    await show(choice === 'approve' ? 'Approved' : 'Declined', await c.decide(id, choice))
  }

  const addFiles = (files: FileList | null): void => { if (files?.length) void c.addFiles(Array.from(files)) }
  const download = async (): Promise<void> => {
    for (const f of await c.exportDocuments()) {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([f.text]))
      a.download = f.path.replace(/\//g, '_')
      a.click()
      URL.revokeObjectURL(a.href)
    }
  }

  const decisions = (design.decisions ?? {}) as Record<string, { operation: string }>
  const actions = template.manifest.actions
  const main = actions.find((a) => !a.decision) ?? actions[0]
  const label = (name: string, decision?: string): string => (decision && decisions[decision]?.operation === 'undo' ? 'Undo the last move' : words(name))
  const busy = state.phase !== 'ready'
  const accept = template.manifest.folders[0]?.extensions ?? []
  const connected = key.verdict?.ok ? key.verdict : undefined
  const judgements = Object.entries((design.judgements ?? {}) as Record<string, { system: string }>)

  return (
    <main className="app-screen">
      <header>
        <h1>{template.title}</h1>
        <p className="app-sub">An app that works on files you add. It asks before it changes anything, you can undo, and it stops at your spending limit.</p>
      </header>

      <section className="app-card" aria-label="What this app does">
        <h2>What this app does</h2>
        <ul>{actions.map((a) => <li key={a.name}><b>{label(a.name, a.decision)}.</b> {a.description}</li>)}</ul>
      </section>

      <section className="app-card app-warning" aria-label="Before you start">
        <h2>Before you start</h2>
        <p><b>Someone else made this app.</b> It can give wrong or misleading answers. It can use your model up to your spending limit. The files you add are sent to the model provider you choose, with the app’s instructions, which you can read below. This is early software and has <b>not had an independent security review</b>. Use a key made for this, with a low limit of its own, and do not add files you could not bear to share with that provider.</p>
        <details>
          <summary>The instructions this app gives the model</summary>
          {judgements.map(([name, j]) => <div key={name}><h3>{words(name)}</h3><p className="app-pre">{j.system}</p></div>)}
        </details>
      </section>

      <Step n={1} title="Connect a model" done={!!connected}>
        {providers.length > 1 && (
          <div className="app-choice" role="radiogroup" aria-label="Provider">
            {providers.map((p) => (
              <label key={p}><input type="radio" name="provider" checked={provider === p} onChange={() => { held.current = ''; setKey({}); void c.clearKey(); if (backendKey) void c.setValue(backendKey, p) }} /> {NAMES[p]}</label>
            ))}
          </div>
        )}
        {connected ? (
          <>
            <p className="app-good" role="status">Connected to {NAMES[provider]}. This key can spend at most {money(connected.left, connected.currency)}.</p>
            <button type="button" className="app-quiet" onClick={() => { held.current = ''; setKey({}); void c.clearKey() }}>Forget the key</button>
          </>
        ) : (
          <>
            {provider === 'openrouter' ? (
              <>
                <p>A model is the AI that reads your files. You pay its provider, not us. OpenRouter asks you to sign in and sets up a key with a ${CEILING.USD} limit. Add a little credit there first.</p>
                <button type="button" className="app-main" disabled={key.checking} onClick={() => void connect()}>Connect with OpenRouter</button>
              </>
            ) : (
              <p>Make a key at <a href="https://platform.deepseek.com/api_keys" target="_blank" rel="noreferrer">DeepSeek</a>. This works only while your DeepSeek balance is ${CEILING.USD} (or {CEILING.CNY} CNY) or less.</p>
            )}
            <details open={provider === 'deepseek'}>
              <summary>Paste a key instead</summary>
              <form onSubmit={(e) => { e.preventDefault(); void use(provider, typed) }}>
                <label>Your {NAMES[provider]} key <input type="password" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} /></label>
                <button type="submit" disabled={!typed.trim() || key.checking}>Use this key</button>
              </form>
            </details>
            <p className="app-note">The key stays in this tab until you close it.</p>
          </>
        )}
        {key.checking && <p role="status">Checking the key…</p>}
        {key.problem && <p className="app-bad" role="alert">{key.problem}</p>}
      </Step>

      <Step n={2} title="Add your files" done={state.documents.length > 0}>
        <div className="app-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); addFiles(e.dataTransfer.files) }}>
          <label>Choose files, or drop them here <input type="file" multiple accept={accept.join(',')} onChange={(e) => { addFiles(e.target.files); e.target.value = '' }} /></label>
          {accept.length > 0 && <p className="app-note">Text files ending in {accept.join(', ')}. You add copies; the files on your computer are never changed.</p>}
        </div>
        <ul className="app-files">{state.documents.map((d) => <li key={d.path}>{d.path}</li>)}</ul>
        {state.skipped.map((s) => <p key={s.name} className="app-bad">{s.name} was left out: {s.reason}</p>)}
        {state.documents.length > 0 && (
          <>
            <button type="button" className="app-quiet" onClick={() => void download()}>Download the files</button>
            <button type="button" className="app-quiet" onClick={() => { void c.removeAllDocuments(); setAnswers([]); setSummary(undefined) }}>Remove all</button>
          </>
        )}
      </Step>

      <Step n={3} title="Run">
        <div className="app-actions">
          {actions.map((a) => (
            <button key={a.name} type="button" className={a === main ? 'app-main' : ''} title={a.description} disabled={busy || state.decisions.length > 0} onClick={() => void run(a.name)}>{label(a.name, a.decision)}</button>
          ))}
        </div>
        <label className="app-cap">Stop after spending, in dollars <input type="number" min="0" step="0.1" value={Number(capKey ? state.values[capKey] : 0)} onChange={(e) => { if (capKey) void c.setValue(capKey, Number(e.target.value)) }} /></label>
        <p className="app-note" aria-label="Spent so far">Spent {money(state.spend.spentUsd)}{state.spend.capUsd !== undefined ? ` of ${money(state.spend.capUsd)}` : ''}.</p>
        {busy && <p role="status">{state.trace.at(-1)?.text ?? 'Working…'}</p>}
        {state.error && <p className="app-bad" role="alert">{state.error}</p>}
        {summary && (
          <div className={summary.bad ? 'app-result app-bad' : 'app-result'} role="status">
            <b>{words(summary.action)}</b>
            <ul>{summary.lines.map((l) => <li key={l}>{l}</li>)}</ul>
          </div>
        )}
      </Step>

      {state.decisions.map((d) => (
        <section key={d.id} className="app-card app-approve" aria-label="Needs your approval">
          <h2>Needs your approval</h2>
          <p><b>{d.summary}</b></p>
          {d.details && !d.items?.length && <p className="app-pre">{d.details}</p>}
          {d.items && <ul>{d.items.map((i) => <li key={i.id}>{i.label}</li>)}</ul>}
          {(d.warnings ?? []).map((w) => <p key={w} className="app-bad">{w}</p>)}
          <p>{d.reversible ? 'You can undo this.' : 'This cannot be undone.'} It changes only the copies in this tab.</p>
          <div className="app-actions">{d.choices.map((ch) => <button key={ch.id} type="button" className={ch.id === 'approve' ? 'app-main' : ''} onClick={() => void decide(d.id, ch.id)}>{ch.label}</button>)}</div>
        </section>
      ))}

      {answers.map(([record, rows]) => (
        <section key={record} className="app-card" aria-label="Answers">
          <h2>What the model said</h2>
          <ul className="app-answers">
            {Object.entries(rows).map(([file, answer]) => (
              <li key={file}>
                <b>{file}</b>
                <dl>{Object.entries(answer as Record<string, unknown>).filter(([k, v]) => v !== file && !/id$/i.test(k)).map(([k, v]) => (
                  <div key={k}><dt>{words(k)}</dt><dd>{typeof v === 'boolean' ? (v ? 'Yes' : 'No') : typeof v === 'object' ? JSON.stringify(v) : String(v)}</dd></div>
                ))}</dl>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </main>
  )
}

/** The kept answers of each record, without those of records that hold nothing. */
function groupByRecord(all: Record<string, unknown>, design: Record<string, unknown>): Record<string, Record<string, unknown>> {
  const name = Object.keys((design.records ?? {}) as object)[0] ?? 'answers'
  return Object.keys(all).length ? { [name]: all } : {}
}

function Step({ n, title, done, children }: { n: number; title: string; done?: boolean; children: ReactNode }) {
  return (
    <section className="app-card" aria-label={title}>
      <h2><span className={done ? 'app-step app-step--done' : 'app-step'}>{done ? '✓' : n}</span> {title}</h2>
      {children}
    </section>
  )
}
