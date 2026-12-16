/**
 * The Run panel: a template running in this tab. A thin view over run-controller.ts. Documents are added from a file input, the model
 * key is held for the tab only, an approval changes the copy of the files kept in the tab (and the screen says so), and every step is
 * in the trace. Nothing is sent anywhere except the model call to the provider the person chose.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { createRunController, type RunController, type RunTemplate } from './run-controller'
import { handOffDesign } from './handoff'
import { openProject } from './project-open'
import { shippedTemplates } from './templates'

function useController(template: RunTemplate): RunController {
  const controller = useMemo(() => createRunController(template), [template])
  useEffect(() => void controller.init(), [controller])
  return controller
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

export function Run({ template, settings, onOpen }: { template: RunTemplate; settings?: Parameters<RunController['applyProjectSettings']>[0]; onOpen?: (file: File) => void }) {
  const c = useController(template)
  useEffect(() => { if (settings) void c.init().then(() => c.applyProjectSettings(settings)) }, [c, settings])
  const state = useSyncExternalStore(c.subscribe, c.state)
  const [key, setKey] = useState('')
  const m = template.manifest
  const backend = m.settings.find((s) => s.role === 'model_backend')
  const cap = m.settings.find((s) => s.role === 'spend_cap')
  const busy = state.phase !== 'ready'
  return (
    <main className="run" aria-label={template.title}>
      <h1>{template.title}</h1>
      <p className="run-where">{m.whereItRuns}.</p>
      {state.error && <p role="alert" className="run-bad">{state.error}</p>}

      <section aria-label="Model">
        <h2>Model</h2>
        {backend && (
          <label>
            Provider{' '}
            <select value={String(state.values[backend.key] ?? '')} onChange={(e) => void c.setValue(backend.key, e.target.value)}>
              {(backend.choices ?? []).map((b) => <option key={b}>{b}</option>)}
            </select>
          </label>
        )}{' '}
        <label>
          Key{' '}
          <input type="password" autoComplete="off" value={key} placeholder={state.keyPresent ? 'held for this tab' : 'your API key'} onChange={(e) => setKey(e.target.value)} />
        </label>{' '}
        <button className="btn" disabled={!key} onClick={() => void c.setKey(key).then(() => setKey(''))}>Use for this tab</button>
        {state.keyPresent && <button className="btn" onClick={() => void c.clearKey()}>Forget the key</button>}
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
        {m.actions.filter((a) => !a.decision).map((a) => (
          <button key={a.name} className="btn" disabled={busy} title={a.description} onClick={() => void c.start(a.name)}>{a.name}</button>
        ))}
        {m.actions.filter((a) => a.decision).map((a) => (
          <button key={a.name} className="btn" disabled={busy} title={a.description} onClick={() => void c.start(a.name)}>{a.name}</button>
        ))}
      </section>

      {state.decisions.map((d) => (
        <section key={d.id} className="run-decision" aria-label="Needs your approval">
          <h2>Needs your approval</h2>
          <p><strong>{d.summary}</strong></p>
          {d.details && <pre>{d.details}</pre>}
          {d.items && <ul>{d.items.map((i) => <li key={i.id}>{i.label}</li>)}</ul>}
          {(d.warnings ?? []).map((w) => <p key={w} className="run-warn">{w}</p>)}
          <p>{d.reversible ? 'This can be undone.' : 'This cannot be undone.'} It changes the copy of the files kept in this tab; your own folder is not touched. Download the documents to take the result out.</p>
          {d.choices.map((ch) => <button key={ch.id} className="btn" onClick={() => void c.decide(d.id, ch.id)}>{ch.label}</button>)}
        </section>
      ))}

      <section aria-label="Project">
        <h2>Project</h2>
        {onOpen && (
          <p>
            <label>Open a project <input type="file" accept=".bah" aria-label="Open a project" onChange={(e) => { const f = e.target.files?.[0]; if (f) onOpen(f); e.target.value = '' }} /></label>
          </p>
        )}
        <p className="run-note">A project is this app's design and its test cases in one file (.bah). It holds your provider and cap, never your key or your documents. Open it in the installed runtime or the design view.</p>
        {template.project && <button className="btn" onClick={() => { if (handOffDesign(template.project!.design)) window.location.hash = '#design' }}>Open the design</button>}
        <button className="btn" onClick={() => { const r = c.exportProject(); if (r.ok) save(r.fileName, r.bytes, 'application/zip'); else alert(r.message) }}>Export the project (.bah)</button>
      </section>

      {state.result.length > 0 && <section aria-label="Result"><h2>Result</h2><pre>{state.result.join('\n')}</pre></section>}

      <section aria-label="Trace">
        <h2>What happened</h2>
        <ol>{state.trace.map((t) => <li key={t.n} className={t.tone ? `run-${t.tone}` : undefined}>{t.text}</li>)}</ol>
      </section>
    </main>
  )
}

/** `#run` opens the first shipped template; `#run/<id>` a named one. */
export function RunSurface({ id, templates: given }: { id?: string; templates?: RunTemplate[] }) {
  const templates = useMemo(() => given ?? shippedTemplates(), [given])
  const [opened, setOpened] = useState<{ template: RunTemplate; settings: Parameters<RunController['applyProjectSettings']>[0] } | undefined>()
  const [note, setNote] = useState<string | undefined>()
  const template = opened?.template ?? templates.find((t) => t.id === id) ?? templates[0]
  if (!template) return <main className="run"><p>No template was built into this copy of the Studio. Run <code>node scripts/build-templates.mjs</code>, then build again.</p></main>
  const open = (file: File): void => {
    void file.arrayBuffer().then((buf) => {
      const r = openProject(new Uint8Array(buf), templates)
      if (r.kind === 'template') {
        setOpened({ template: r.template, settings: r.settings })
        setNote(`Opened "${r.name}".`)
      } else setNote(r.message)
    })
  }
  return (
    <>
      {note && <p role="status" className="run run-note" style={{ minHeight: 0, paddingBottom: 0 }}>{note}</p>}
      <Run key={template.id + (opened ? ':opened' : '')} template={template} settings={opened?.settings} onOpen={open} />
    </>
  )
}
