/**
 * The Run panel: a template running in this tab. A thin view over run-controller.ts. Documents are added from a file input, the model
 * key is held for the tab only, an approval changes the copy of the files kept in the tab (and the screen says so), and every step is
 * in the trace. Nothing is sent anywhere except the model call to the provider the person chose.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { plainSummary, whatCouldGoWrong } from '@buildaharness/project'
import partsCatalogue from '@buildaharness/nodes/parts.json'
import { type CaseResult, type RunController, type RunTemplate } from '../app-screen/run-controller'
import { handOffDesign } from './handoff'
import { openProject } from './project-open'
import { shippedTemplates } from './templates'
import { metrics, type Metrics } from './metrics'
import { fetchProject } from './fetch-project'
import { TemplateCards } from './TemplateCards'
import { KeyEntry } from './KeyEntry'
import { ProviderGuide } from './ProviderGuide'
import { chooseApp, sharedController } from './current-app'
import { studioProvider, useStudioProvider } from './session-key'
import { openProjectStore, type ProjectStore, type StoredProject } from './project-store'

function useController(template: RunTemplate): RunController {
  const controller = sharedController(template)
  useEffect(() => void controller.init(), [controller])
  return controller
}

function Plain({ template }: { template: RunTemplate }) {
  const p = plainSummary(template.manifest)
  const risks = template.project ? whatCouldGoWrong(template.project.design, partsCatalogue as never).filter((r) => r.effect !== 'none') : []
  return (
    <section aria-label="What this app does">
      <h2>What this app does</h2>
      <h3>It can</h3>
      <ul>{p.canDo.map((l) => <li key={l}>{l}</li>)}</ul>
      {p.asksFirst.length > 0 && <><h3>It asks you first</h3><ul>{p.asksFirst.map((l) => <li key={l}>{l}</li>)}</ul></>}
      {p.reads.length > 0 && <><h3>It reads</h3><ul>{p.reads.map((l) => <li key={l}>{l}</li>)}</ul></>}
      <h3>What leaves this machine</h3>
      <ul>{p.sends.map((l) => <li key={l}>{l}</li>)}</ul>
      <h3>It never</h3>
      <ul>{p.never.map((l) => <li key={l}>{l}</li>)}</ul>
      {risks.length > 0 && (
        <>
          <h3>What could go wrong</h3>
          <ul>
            {risks.map((r) => (
              <li key={`${r.kind}.${r.action}.${r.step}`}>
                {r.kind === 'decision' ? `Decision ${r.action}` : `${r.action}, step ${r.step}`}: {r.effect === 'read' ? 'reads' : r.effect === 'irreversible' ? 'changes, and it cannot be put back,' : 'changes, and it can be put back,'}{r.where.length ? ` ${r.where.join('; ')}` : ''}{r.unguarded ? '. It does not ask first on its own.' : r.approval !== 'none' ? '. It asks first.' : '.'}{r.failure ? ` If it fails: ${r.failure}` : ''}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

function Cases({ template }: { template: RunTemplate }) {
  const [results, setResults] = useState<CaseResult[] | undefined>()
  const [running, setRunning] = useState(false)
  const cases = template.project?.cases ?? []
  if (!template.runCases || cases.length === 0) return null
  const run = (): void => {
    setRunning(true)
    template.runCases!(cases).then((r) => { metrics.record('cases_run', template.id); if (r.some((x) => !x.ok)) metrics.record('cases_failed', template.id); setResults(r) }, (e: unknown) => setResults([{ name: 'the cases', ok: false, problems: [e instanceof Error ? e.message : String(e)] }])).finally(() => setRunning(false))
  }
  const failed = results?.filter((r) => !r.ok).length ?? 0
  return (
    <section aria-label="Cases">
      <h2>Cases</h2>
      <p className="run-note">Each case is a short scripted run of this app with a pretend model, so it costs nothing and needs no key. It checks the app does what its design says.</p>
      <button className="btn" disabled={running} onClick={run}>Run all cases ({cases.length})</button>
      {results && <p role="status">{failed === 0 ? `All ${results.length} cases pass.` : `${failed} of ${results.length} cases fail.`}</p>}
      {results && <ul>{results.map((r) => <li key={r.name} className={r.ok ? undefined : 'run-bad'}>{r.ok ? 'passes' : 'fails'}: {r.name}{r.problems.map((p) => <div key={p}><small>{p}</small></div>)}</li>)}</ul>}
    </section>
  )
}

function Usage({ counter }: { counter: Metrics }) {
  const [, tick] = useState(0)
  const rows = Object.entries(counter.snapshot())
  return (
    <section aria-label="Usage counts">
      <h2>Usage counts</h2>
      <label><input type="checkbox" checked={counter.enabled()} onChange={(e) => { counter.setEnabled(e.target.checked); tick((n) => n + 1) }} /> Keep simple counts on this device</label>
      <p className="run-note">Off unless you turn it on. A count is only a name (such as "run finished") and the template. Never a document, a key or an answer. Nothing is sent anywhere.</p>
      {counter.enabled() && rows.length > 0 && (
        <>
          <ul>{rows.map(([name, by]) => <li key={name}>{name.replace(/_/g, ' ')}: {Object.entries(by).map(([t, n]) => `${t} ${n}`).join(', ')}</li>)}</ul>
          <button className="btn" onClick={() => { counter.clear(); tick((n) => n + 1) }}>Clear the counts</button>
        </>
      )}
    </section>
  )
}

function Code({ template }: { template: RunTemplate }) {
  const [files, setFiles] = useState<{ path: string; text: string }[] | undefined>()
  const [shown, setShown] = useState<string | undefined>()
  if (!template.sources) return null
  const load = (): void => void template.sources!().then((f) => { setFiles(f); setShown(f.find((x) => x.path === 'src/app.ts')?.path ?? f[0]?.path) })
  const file = files?.find((f) => f.path === shown)
  return (
    <section aria-label="Code">
      <h2>Code</h2>
      <p className="run-note">The same project as code, read only: what this app is made of. Edit the design in the design view, and the code is generated again.</p>
      {!files && <button className="btn" onClick={load}>Show the code</button>}
      {files && (
        <>
          <label>File{' '}<select value={shown} onChange={(e) => setShown(e.target.value)}>{files.map((f) => <option key={f.path}>{f.path}</option>)}</select></label>
          <pre tabIndex={0} aria-label="Source" className="run-code">{file?.text}</pre>
        </>
      )}
    </section>
  )
}

function save(name: string, bytes: Uint8Array | string, type: string): void {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type }))
  a.download = name
  a.click()
  URL.revokeObjectURL(a.href)
}

function download(files: { path: string; text: string }[]): void {
  // one text file with every document, so no archive library is needed in a page
  const body = files.map((f) => `===== ${f.path} =====\n${f.text}`).join('\n\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([body], { type: 'text/plain' }))
  a.download = 'documents.txt'
  a.click()
  URL.revokeObjectURL(a.href)
}

/** Open a project from a link: the file is fetched here, in the tab, from an address the person types; nothing is sent to it but the request. */
function OpenLink({ onOpen }: { onOpen: (url: string) => void }) {
  const [url, setUrl] = useState('')
  return (
    <p>
      <label>Open from a link <input type="url" aria-label="Open from a link" placeholder="https://example.com/app.bah" value={url} onChange={(e) => setUrl(e.target.value)} /></label>{' '}
      <button className="btn" disabled={!url.trim()} onClick={() => onOpen(url.trim())}>Open</button>
    </p>
  )
}

function Saved({ store, template, bytes, onOpen }: { store: ProjectStore; template: string; bytes: () => { ok: true; bytes: Uint8Array; fileName: string } | { ok: false; message: string }; onOpen: (bytes: Uint8Array) => void }) {
  const [rows, setRows] = useState<StoredProject[]>([])
  const [problem, setProblem] = useState<string | undefined>()
  const refresh = (): void => void store.list().then(setRows)
  useEffect(refresh, [store])
  const keep = (): void => {
    const r = bytes()
    if (!r.ok) return setProblem(r.message)
    store.put(r.fileName.replace(/\.bah$/, ''), r.bytes).then(() => { metrics.record('project_kept', template); setProblem(undefined); refresh() }, (e: unknown) => setProblem(e instanceof Error ? e.message : String(e)))
  }
  return (
    <section aria-label="Kept in this browser">
      <h2>Kept in this browser</h2>
      {problem && <p role="alert" className="run-bad">{problem}</p>}
      <button className="btn" onClick={keep}>Keep this project here</button>
      <p className="run-note">{store.persistent ? 'Only the design, cases, provider and cap are kept: no key, no documents. Clearing site data removes them.' : 'This browser blocks storage, so projects cannot be kept here. Export the project as a file instead.'}</p>
      <ul>
        {rows.map((r) => (
          <li key={r.name}>
            {r.name} <small>{r.savedAt.slice(0, 10)}, {r.size} bytes</small>{' '}
            <button className="btn" onClick={() => void store.get(r.name).then((b) => b && onOpen(b))}>Open {r.name}</button>
            <button className="btn" aria-label={`Remove ${r.name}`} onClick={() => void store.remove(r.name).then(refresh)}>Remove</button>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function Run({ template, settings, onOpen, onOpenLink, store, onOpenBytes }: { template: RunTemplate; settings?: Parameters<RunController['applyProjectSettings']>[0]; onOpen?: (file: File) => void; onOpenLink?: (url: string) => void; store?: ProjectStore; onOpenBytes?: (bytes: Uint8Array) => void }) {
  const c = useController(template)
  useEffect(() => { if (settings) void c.init().then(() => c.applyProjectSettings(settings)) }, [c, settings])
  const state = useSyncExternalStore(c.subscribe, c.state)
  const m = template.manifest
  const backend = m.settings.find((s) => s.role === 'model_backend')
  const cap = m.settings.find((s) => s.role === 'spend_cap')
  const [chosen, chooseProvider] = useStudioProvider()
  const picked = studioProvider.chosen
  const backendKey = backend?.key
  // the provider picked anywhere in the Studio (the Model key popup, Build) is the one this app uses, once anyone has picked
  useEffect(() => {
    if (backendKey && picked && (backend?.choices ?? []).includes(chosen) && state.values[backendKey] !== chosen) void c.setValue(backendKey, chosen)
  }, [c, backendKey, backend?.choices, chosen, picked, state.values])
  const busy = state.phase !== 'ready'
  const shown = state.decisions.length
  const before = [
    ...(backend && !state.keyPresent ? ['add your key in the Model section above'] : []),
    ...(m.folders.length > 0 && state.documents.length === 0 ? ['add documents in the Documents section above'] : []),
  ]
  useEffect(() => { if (shown > 0) metrics.record('approval_shown', template.id) }, [shown, template.id])
  return (
    <section className="run" aria-label={template.title}>
      <h1 id="run-app-title" tabIndex={-1}>{template.title}</h1>
      <p className="run-where">{m.whereItRuns}.</p>
      {state.error && <p role="alert" className="run-bad">{state.error}</p>}

      <section aria-label="Model">
        <h2>Model</h2>
        {backend && (
          <label>
            Provider{' '}
            <select value={String(state.values[backend.key] ?? '')} onChange={(e) => { chooseProvider(e.target.value); void c.setValue(backend.key, e.target.value) }}>
              {(backend.choices ?? []).map((b) => <option key={b}>{b}</option>)}
            </select>
          </label>
        )}
        {backend && <ProviderGuide backend={String(state.values[backend.key] ?? '')} />}{' '}
        <KeyEntry backend={backend ? String(state.values[backend.key] ?? '') : undefined} held={state.keyPresent} onUse={(k) => c.setKey(k)} onForget={() => c.clearKey()} />
        <p className="run-note">The key stays in this tab until you close it. It is sent to the provider you chose and nowhere else.</p>
        {cap && (
          <label>
            Spending cap, in dollars{' '}
            <input type="number" min="0" step="0.1" value={Number(state.values[cap.key] ?? 0)} onChange={(e) => void c.setValue(cap.key, Number(e.target.value))} />
          </label>
        )}
        <p aria-label="Spent so far">Spent {state.spend.spentUsd.toFixed(4)} dollars{state.spend.capUsd !== undefined ? ` of ${state.spend.capUsd.toFixed(2)}` : ''}.</p>
      </section>

      <section aria-label="Documents">
        <h2>Documents</h2>
        <input type="file" multiple accept={(m.folders[0]?.extensions ?? []).join(',')} aria-label="Add documents" onChange={(e) => void c.addFiles(Array.from(e.target.files ?? [])).then(() => (e.target.value = ''))} />
        <p className="run-note">{state.persistent ? 'Kept in this browser until you remove them.' : 'Kept until you close this tab (this browser blocks storage).'} They are not uploaded anywhere.</p>
        <ul>{state.documents.map((d) => <li key={d.path}>{d.path} <small>{d.size} bytes</small></li>)}</ul>
        {state.skipped.length > 0 && <ul aria-label="Left out">{state.skipped.map((s) => <li key={s.name} className="run-warn">{s.name}: {s.reason}</li>)}</ul>}
        {state.documents.length > 0 && (
          <>
            <button className="btn" onClick={() => void c.exportDocuments().then(download)}>Download the documents</button>
            <button className="btn" onClick={() => void c.removeAllDocuments()}>Remove all</button>
          </>
        )}
      </section>

      <section aria-label="Actions">
        <h2>Run</h2>
        {before.length > 0 && <p className="run-note" aria-label="Before you run">Before you run: {before.join(', and ')}. Some actions, such as listing the documents, work without a key.</p>}
        {m.actions.filter((a) => !a.decision).map((a) => (
          <button key={a.name} className="btn" disabled={busy} title={a.description} onClick={() => void c.start(a.name).then((o) => metrics.record(o.status === 'done' ? 'run_finished' : 'run_failed', template.id))}>{a.name}</button>
        ))}
        {m.actions.filter((a) => a.decision).map((a) => (
          <button key={a.name} className="btn" disabled={busy} title={a.description} onClick={() => void c.start(a.name).then((o) => metrics.record(o.status === 'done' ? 'run_finished' : 'run_failed', template.id))}>{a.name}</button>
        ))}
      </section>

      {state.decisions.map((d) => (
        <section key={d.id} className="run-decision" aria-label="Needs your approval">
          <h2>Needs your approval</h2>
          <p><strong>{d.summary}</strong></p>
          {d.details && <pre tabIndex={0} aria-label="Details">{d.details}</pre>}
          {d.items && <ul>{d.items.map((i) => <li key={i.id}>{i.label}</li>)}</ul>}
          {(d.warnings ?? []).map((w) => <p key={w} className="run-warn">{w}</p>)}
          <p>{d.reversible ? 'This can be undone.' : 'This cannot be undone.'} It changes the copy of the files kept in this tab; your own folder is not touched. Download the documents to take the result out.</p>
          {d.choices.map((ch) => <button key={ch.id} className="btn" onClick={() => void c.decide(d.id, ch.id)}>{ch.label}</button>)}
        </section>
      ))}

      {state.result.length > 0 && <section aria-label="Result"><h2>Result</h2><pre tabIndex={0} aria-label="Result text">{state.result.join('\n')}</pre></section>}

      <section aria-label="Trace">
        <h2>What happened</h2>
        <ol>{state.trace.map((t) => <li key={t.n} className={t.tone ? `run-${t.tone}` : undefined}>{t.text}</li>)}</ol>
      </section>

      {/* what the app is and how to keep it: after the part a person does */}
      <Plain template={template} />

      <section aria-label="Project">
        <h2>Project</h2>
        {onOpen && (
          <p>
            <label>Open a project <input type="file" accept=".bah" aria-label="Open a project" onChange={(e) => { const f = e.target.files?.[0]; if (f) onOpen(f); e.target.value = '' }} /></label>
          </p>
        )}
        {onOpenLink && <OpenLink onOpen={onOpenLink} />}
        <p className="run-note">A project is this app's design and its test cases in one file (.bah). It holds your provider and cap, never your key or your documents. Open it in the design view, or on your own machine with the local runtime (<code>bah test file.bah</code> runs its cases, <code>bah run file.bah</code> runs the app on real folders); the local runtime is not released yet.</p>
        {template.project && <button className="btn" onClick={() => { chooseApp(template.id); if (handOffDesign(template.project!.design, undefined, template.project!.cases)) window.location.hash = '#design' }}>Open the design</button>}
        <button className="btn" onClick={() => { const r = c.exportProject(); if (r.ok) { save(r.fileName, r.bytes, 'application/zip'); metrics.record('project_exported', template.id) } else alert(r.message) }}>Export the project (.bah)</button>
      </section>

      <Cases template={template} />

      <Code template={template} />

      {store && onOpenBytes && <Saved store={store} template={template.id} bytes={() => c.exportProject()} onOpen={onOpenBytes} />}

      <Usage counter={metrics} />
    </section>
  )
}

/** `#run` opens the first shipped template; `#run/<id>` a named one. */
export function RunSurface({ id, templates: given, cards = true }: { id?: string; templates?: RunTemplate[]; /** The cards that pick another app. The popup over the canvas leaves them out: the canvas has its own chooser, and this popup is for the app on it. */ cards?: boolean }) {
  const templates = useMemo(() => given ?? shippedTemplates(), [given])
  const [opened, setOpened] = useState<{ template: RunTemplate; settings: Parameters<RunController['applyProjectSettings']>[0] } | undefined>()
  const [note, setNote] = useState<string | undefined>()
  const [other, setOther] = useState<{ design: unknown; cases: { name: string; text: string }[] } | undefined>()
  const [store, setStore] = useState<ProjectStore | undefined>()
  useEffect(() => { void openProjectStore().then(setStore, () => setStore(undefined)) }, [])
  // another app put on the canvas replaces whatever was opened from a file here
  useEffect(() => { setOpened(undefined); setNote(undefined); setOther(undefined) }, [id])
  const template = opened?.template ?? templates.find((t) => t.id === id) ?? templates[0]
  if (!template) return <section className="run"><p>No template was built into this copy of the Studio. Run <code>node scripts/build-templates.mjs</code>, then build again.</p></section>
  const openBytes = (bytes: Uint8Array): void => {
    const r = openProject(bytes, templates)
    setOther(r.kind === 'other' ? { design: r.design, cases: r.cases } : undefined)
    if (r.kind === 'template') {
      setOpened({ template: r.template, settings: r.settings })
      setNote(`Opened "${r.name}".`)
    } else setNote(r.message)
  }
  const openLink = (url: string): void => {
    void fetchProject(url).then((r) => (r.ok ? openBytes(r.bytes) : (setOther(undefined), setNote(r.message))))
  }
  const open = (file: File): void => void file.arrayBuffer().then((buf) => openBytes(new Uint8Array(buf)))
  return (
    <>
      {cards && templates.length > 1 && <TemplateCards scrollToApp templates={templates} currentId={opened ? undefined : template.id} onPick={() => { setOpened(undefined); setNote(undefined); setOther(undefined) }} />}
      {note && <p role="status" className="run run-note" style={{ minHeight: 0, paddingBottom: 0 }}>{note}</p>}
      {other && <p className="run" style={{ minHeight: 0, paddingBottom: 0 }}><button className="btn" onClick={() => { if (handOffDesign(other.design, undefined, other.cases)) window.location.hash = '#design' }}>Open in the design view</button></p>}
      <Run key={template.id + (opened ? ':opened' : '')} template={template} settings={opened?.settings} onOpen={open} onOpenLink={openLink} store={store} onOpenBytes={openBytes} />
    </>
  )
}
