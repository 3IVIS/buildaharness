/**
 * The design surface: a thin view over design-state.ts. Left: the parts catalogue. Middle: the design (click a value to
 * edit it). Right: the problems the validator finds, live. One primary button per section; everything else is a click on
 * the thing itself or an icon.
 */
import type React from 'react'
import { createContext, useContext, useMemo, useReducer, useRef, useState } from 'react'
import type { PartCatalogue } from '@buildaharness/flow-spec/design'
import partsFile from '@buildaharness/nodes/parts.json'
import {
  designFileName, designReducer, describeParts, exportChecks, explainRefusal, fieldChoices, FRAMEWORKS, initialState, isLinearFlow,
  issuesUnder, parseDesignFile, partApproval, serialiseDesign, stepConfigKeys, validateDraft,
} from './design-state'
import type { DesignAction, DesignState, Json, PartSummary } from './design-state'

const catalogue = partsFile as unknown as PartCatalogue

type Dispatch = (a: DesignAction) => void
const isObj = (v: Json | undefined): v is { [k: string]: Json } => typeof v === 'object' && v !== null && !Array.isArray(v)

/** A value that turns into an input when clicked and commits on Enter or blur. Lists are comma separated. */
function Editable({ value, onCommit, label }: { value: Json | undefined; onCommit: (v: Json | undefined) => void; label: string }) {
  const [editing, setEditing] = useState(false)
  const text = Array.isArray(value) ? value.join(', ') : value === undefined ? '' : String(value)
  if (!editing) {
    return (
      <button className="ds-value" aria-label={`Edit ${label}`} onClick={() => setEditing(true)}>
        {text === '' ? <em>empty</em> : text}
      </button>
    )
  }
  const commit = (raw: string) => {
    setEditing(false)
    if (raw === text) return
    if (raw.trim() === '') return onCommit(undefined)
    if (Array.isArray(value)) return onCommit(raw.split(',').map((s) => s.trim()).filter(Boolean))
    if (typeof value === 'number') return onCommit(Number.isNaN(Number(raw)) ? raw : Number(raw))
    if (typeof value === 'boolean') return onCommit(raw === 'true')
    onCommit(raw)
  }
  return (
    <input
      className="ds-input" aria-label={label} autoFocus defaultValue={text}
      onBlur={(e) => commit(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter') commit(e.currentTarget.value); if (e.key === 'Escape') setEditing(false) }}
    />
  )
}

/** What Fields needs from the surface: the design (for choices) and where to send changes. */
const FieldsContext = createContext<{ state: DesignState; cat: PartCatalogue; send: Dispatch } | null>(null)

const isScalar = (v: Json): boolean => v === null || typeof v !== 'object'

/** A fixed or design-derived choice; a value that is not among the choices stays selectable so nothing is silently lost. */
function Choice({ value, options, label, onPick }: { value: Json | undefined; options: string[]; label: string; onPick: (v: string) => void }) {
  const current = value === undefined ? '' : String(value)
  const all = current && !options.includes(current) ? [current, ...options] : options
  return (
    <select aria-label={label} value={current} onChange={(e) => onPick(e.target.value)}>
      {current === '' && <option value="">choose</option>}
      {all.map((o) => <option key={o}>{o}</option>)}
    </select>
  )
}

/** The `properties` of a schema: each property is a small object with a remove icon; a name box adds one. */
function SchemaProperties({ value, path }: { value: { [k: string]: Json }; path: (string | number)[] }) {
  const ctx = useContext(FieldsContext)!
  return (
    <div className="ds-nest">
      {Object.entries(value).map(([name, v]) => (
        <details key={name}>
          <summary>
            {name} <span className="ds-muted">{isObj(v) ? String(v.type ?? '') : ''}</span>
            <button className="btn btn--icon" aria-label={`Remove property ${path.join('.')}.${name}`} onClick={() => ctx.send({ type: 'remove', path: [...path, name] })}>×</button>
          </summary>
          {isObj(v) && <Fields value={v} path={[...path, name]} />}
        </details>
      ))}
      <AddByName placeholder={`New property of ${path[path.length - 2] ?? 'schema'}`} state={ctx.state} onAdd={ctx.send} make={(name) => ({ type: 'addProperty', path, name })} />
    </div>
  )
}

/** Leaves of an object, editable; nested objects indent; arrays of objects list their items. */
function Fields({ value, path }: { value: { [k: string]: Json }; path: (string | number)[] }) {
  const ctx = useContext(FieldsContext)!
  const { send } = ctx
  const change = (at: (string | number)[], next: Json | undefined) => send(next === undefined ? { type: 'remove', path: at } : { type: 'set', path: at, value: next })
  return (
    <div className="ds-fields">
      {Object.entries(value).map(([key, v]) => {
        const at = [...path, key]
        const label = at.join('.')
        if (key === 'properties' && isObj(v)) return <div key={key}><div className="ds-key">{key}</div><SchemaProperties value={v} path={at} /></div>
        if (isObj(v)) return <div key={key}><div className="ds-key">{key}</div><div className="ds-nest"><Fields value={v} path={at} /></div></div>
        if (Array.isArray(v) && !v.every(isScalar)) {
          return (
            <div key={key}>
              <div className="ds-key">
                {key}
                <button className="btn btn--icon" aria-label={`Add item to ${label}`} onClick={() => send({ type: 'append', path: at, value: v[v.length - 1] ?? {} })}>+</button>
              </div>
              <div className="ds-nest">
                {v.map((item, i) => (
                  <details key={i}>
                    <summary>
                      {key} {i + 1}
                      <button className="btn btn--icon" aria-label={`Remove ${label}.${i}`} onClick={() => send({ type: 'remove', path: [...at, i] })}>×</button>
                    </summary>
                    {isObj(item) ? <Fields value={item} path={[...at, i]} /> : <Editable label={`${label}.${i}`} value={item} onCommit={(n) => change([...at, i], n)} />}
                  </details>
                ))}
              </div>
            </div>
          )
        }
        const choices = fieldChoices(ctx.state.draft, ctx.cat, at)
        return (
          <div key={key} className="ds-row">
            <span className="ds-key">{key}</span>
            {choices ? (
              <Choice label={label} value={v} options={choices} onPick={(next) => change(at, next)} />
            ) : typeof v === 'boolean' ? (
              <input type="checkbox" aria-label={label} checked={v} onChange={(e) => change(at, e.target.checked)} />
            ) : (
              <Editable label={label} value={v} onCommit={(next) => change(at, next)} />
            )}
          </div>
        )
      })}
    </div>
  )
}

function AddByName({ placeholder, onAdd, state, make }: { placeholder: string; onAdd: Dispatch; state: DesignState; make: (name: string) => DesignAction }) {
  const [name, setName] = useState('')
  const action = make(name)
  const refusal = name ? explainRefusal(state, action) : null
  return (
    <div className="ds-add">
      <input className="ds-input" placeholder={placeholder} value={name} aria-label={placeholder} onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && name && !refusal) { onAdd(action); setName('') } }} />
      {refusal && <span className="ds-refusal" role="alert">{refusal}</span>}
    </div>
  )
}

function Catalogue({ parts, onAdd, canAdd }: { parts: PartSummary[]; onAdd: (p: PartSummary, op: string) => void; canAdd: boolean }) {
  const [open, setOpen] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const shown = parts.filter((p) => (p.id + ' ' + p.description).toLowerCase().includes(query.toLowerCase()))
  return (
    <section className="ds-col" aria-label="Parts">
      <h2>Parts</h2>
      <input className="ds-input" placeholder="Filter parts" aria-label="Filter parts" value={query} onChange={(e) => setQuery(e.target.value)} />
      <ul className="ds-list">
        {shown.map((p) => (
          <li key={p.id}>
            <button className="ds-part" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}>
              <strong>{p.id.replace('parts.', '')}</strong> <span className="ds-tag">{p.role}</span>
              {p.stepOperations.length > 0 && <span className="ds-tag ds-tag--ok">usable</span>}
            </button>
            {open === p.id && (
              <div className="ds-detail">
                <p>{p.description}</p>
                <p className="ds-muted">Model calls: {p.modelCalls}. Approval: {p.approval}.</p>
                <div className="ds-support" aria-label="Framework support">
                  {p.support.map((s) => <span key={s.framework} className={`ds-tag ds-tag--${s.level}`}>{s.framework}: {s.level}</span>)}
                </div>
                {p.stepOperations.map((op) => (
                  <button key={op} className="btn btn--primary" disabled={!canAdd} onClick={() => onAdd(p, op)}>Add {op} to action</button>
                ))}
                {p.stepOperations.length === 0 && <p className="ds-muted">{p.isDecision ? 'Used as a decision, not a step.' : 'No code template yet: it cannot be added to an action.'}</p>}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

export function DesignSurface({ catalogueOverride }: { catalogueOverride?: PartCatalogue } = {}) {
  const cat = catalogueOverride ?? catalogue
  const [state, dispatch] = useReducer(designReducer, undefined, () => initialState())
  const [message, setMessage] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const parts = useMemo(() => describeParts(cat), [cat])
  const validation = useMemo(() => validateDraft(state.draft, cat), [state.draft, cat])
  const draft = state.draft
  const actions = isObj(draft.actions) ? draft.actions : {}
  const selected = state.selectedAction && actions[state.selectedAction] ? state.selectedAction : null
  const selectedAction = selected ? actions[selected] : undefined
  const linear = isLinearFlow(selectedAction)
  const nodes = isObj(selectedAction) && isObj(selectedAction.flow) && Array.isArray(selectedAction.flow.nodes) ? selectedAction.flow.nodes : []
  const steps = nodes.filter((n): n is { [k: string]: Json } => isObj(n) && n.type === 'registered_node')

  const send: Dispatch = (a) => {
    const why = explainRefusal(state, a)
    setMessage(why)
    dispatch(a)
  }

  const save = () => {
    const url = URL.createObjectURL(new Blob([serialiseDesign(draft)], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = designFileName(draft)
    a.click()
    URL.revokeObjectURL(url)
  }
  const load = async (file: File) => {
    const result = parseDesignFile(await file.text())
    if (result.ok) { dispatch({ type: 'load', draft: result.draft }); setMessage(null) } else setMessage(result.message)
  }

  const [decisionKind, setDecisionKind] = useState<'move' | 'undo'>('move')
  const exports = useMemo(() => exportChecks(state.draft, cat), [state.draft, cat])
  const chosenExports = Array.isArray(draft.exports) ? draft.exports : []

  const section = (key: string, title: string, make: (n: string) => DesignAction, placeholder: string, extra?: React.ReactNode) => {
    const value = draft[key]
    return (
      <section className="ds-block" aria-label={title}>
        <h3>{title}</h3>
        {isObj(value) && Object.entries(value).map(([name, v]) => (
          <details key={name} open={issuesUnder(validation.issues, `${key}.${name}`).length > 0}>
            <summary>
              {name}
              <button className="btn btn--icon" aria-label={`Remove ${name}`} onClick={() => dispatch({ type: 'remove', path: [key, name] })}>×</button>
            </summary>
            {isObj(v) && key === 'decisions' && typeof v.part === 'string' && (
              <p className="ds-muted">Approval kind of {v.part.split('@')[0]}: {partApproval(cat, v.part) ?? 'unknown part'}; this decision needs {String(v.needs)}.</p>
            )}
            {isObj(v) && <Fields value={v} path={[key, name]} />}
          </details>
        ))}
        <AddByName placeholder={placeholder} state={state} onAdd={send} make={make} />
        {extra}
      </section>
    )
  }

  return (
    <FieldsContext.Provider value={{ state, cat, send }}>
    <div className="ds-root">
      <style>{CSS}</style>
      <header className="ds-head">
        <h1>Design an app</h1>
        <span className="ds-muted">{draft.identity && isObj(draft.identity) ? String(draft.identity.name) : ''}{state.dirty ? ' (unsaved)' : ''}</span>
        <span className="ds-spacer" />
        <a className="btn" href="#" aria-label="Back to the flow canvas">Canvas</a>
        <button className="btn" onClick={() => { if (!state.dirty || window.confirm('Discard the unsaved design?')) dispatch({ type: 'new' }) }}>New</button>
        <button className="btn" onClick={() => fileInput.current?.click()}>Open</button>
        <input ref={fileInput} type="file" accept=".json,application/json" hidden aria-label="Open design file"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void load(f); e.target.value = '' }} />
        <button className="btn btn--primary" onClick={save}>Save {designFileName(draft)}</button>
      </header>
      {message && <div className="ds-refusal" role="alert">{message}</div>}
      <div className="ds-body">
        <Catalogue parts={parts} canAdd={!!selected && linear} onAdd={(p, op) => {
          const part = (cat.parts as readonly { id: string }[]).find((x) => x.id === p.id)
          if (part && selected) send({ type: 'addStep', action: selected, part: part as never, operation: op })
        }} />
        <main className="ds-col" aria-label="Design">
          <section className="ds-block" aria-label="Identity">
            <h3>Identity</h3>
            {isObj(draft.identity) && <Fields value={draft.identity} path={['identity']} />}
          </section>
          <section className="ds-block" aria-label="Model">
            <h3>Model</h3>
            {isObj(draft.model) ? (
              <>
                <Fields value={draft.model} path={['model']} />
                <button className="btn btn--icon" aria-label="Remove model" onClick={() => dispatch({ type: 'remove', path: ['model'] })}>×</button>
              </>
            ) : (
              <button className="btn" onClick={() => send({ type: 'addModel' })}>Add model</button>
            )}
          </section>
          {section('settings', 'Settings', (name) => ({ type: 'addSetting', name }), 'New setting name')}
          {section('ports', 'Ports', (name) => ({ type: 'addPort', name }), 'New folder port name',
            <AddByName placeholder="New extractor name" state={state} onAdd={send} make={(name) => ({ type: 'addExtractor', name })} />)}
          {section('records', 'Records', (name) => ({ type: 'addRecords', name }), 'New records name')}
          {section('judgements', 'Judgements', (name) => ({ type: 'addJudgement', name }), 'New judgement name')}
          {section('decisions', 'Decisions', (name) => ({ type: 'addDecision', name, operation: decisionKind }), 'New decision name',
            <select aria-label="Decision kind" value={decisionKind} onChange={(e) => setDecisionKind(e.target.value as 'move' | 'undo')}>
              <option value="move">move (needs approval)</option><option value="undo">undo (of a move)</option>
            </select>)}
          {section('app_steps', 'App steps', (name) => ({ type: 'addAppStep', name }), 'New app step name')}
          <section className="ds-block" aria-label="Exports">
            <h3>Exports</h3>
            {FRAMEWORKS.map((f) => (
              <label key={f} className="ds-row">
                <input type="checkbox" checked={chosenExports.includes(f)} onChange={() => send({ type: 'toggleExport', framework: f })} /> {f}
              </label>
            ))}
          </section>
          <section className="ds-block" aria-label="Actions">
            <h3>Actions</h3>
            <div className="ds-tabs" role="tablist">
              {Object.keys(actions).map((name) => (
                <button key={name} role="tab" aria-selected={name === selected} className={name === selected ? 'ds-tab ds-tab--on' : 'ds-tab'}
                  onClick={() => dispatch({ type: 'selectAction', name })}>{name}</button>
              ))}
            </div>
            <AddByName placeholder="New action name" state={state} onAdd={send} make={(name) => ({ type: 'addAction', name })} />
            {selected && isObj(selectedAction) && (
              <div className="ds-action">
                <div className="ds-row"><span className="ds-key">description</span>
                  <Editable label="description" value={selectedAction.description} onCommit={(v) => send(v === undefined ? { type: 'remove', path: ['actions', selected, 'description'] } : { type: 'set', path: ['actions', selected, 'description'], value: v })} /></div>
                <div className="ds-row"><span className="ds-key">stop</span>
                  <select aria-label="stop" value={String(selectedAction.stop)} onChange={(e) => send({ type: 'set', path: ['actions', selected, 'stop'], value: e.target.value })}>
                    <option>none</option><option>soft</option><option>hard</option></select></div>
                {Object.keys(isObj(draft.decisions) ? draft.decisions : {}).length > 0 && (
                  <div className="ds-row"><span className="ds-key">decision</span>
                    <select aria-label="decision" value={String(selectedAction.decision ?? '')}
                      onChange={(e) => send(e.target.value === '' ? { type: 'remove', path: ['actions', selected, 'decision'] } : { type: 'set', path: ['actions', selected, 'decision'], value: e.target.value })}>
                      <option value="">none</option>
                      {Object.keys(draft.decisions as object).map((d) => <option key={d}>{d}</option>)}
                    </select></div>
                )}
                <div className="ds-row"><span className="ds-key">returns</span>
                  <Editable label="returns" value={selectedAction.returns ?? []} onCommit={(v) => send(v === undefined ? { type: 'remove', path: ['actions', selected, 'returns'] } : { type: 'set', path: ['actions', selected, 'returns'], value: v })} /></div>
                {!linear && <p className="ds-refusal">This flow has branches or other nodes. Its steps are not editable here; use the design file.</p>}
                <ol className="ds-steps">
                  {steps.map((s) => {
                    const part = (cat.parts as readonly (typeof cat.parts)[number][]).find((p) => p.id === s.node_id)
                    const op = isObj(s.config) ? String(s.config.operation ?? '') : ''
                    const keys = part ? stepConfigKeys(part, op) : {}
                    const config = isObj(s.config) ? s.config : {}
                    return (
                      <li key={String(s.id)}>
                        <strong>{String(s.id)}</strong> <span className="ds-muted">{String(s.node_id)} / {op}</span>
                        <button className="btn btn--icon" aria-label={`Move ${String(s.id)} up`} onClick={() => send({ type: 'moveStep', action: selected, nodeId: String(s.id), by: -1 })}>↑</button>
                        <button className="btn btn--icon" aria-label={`Move ${String(s.id)} down`} onClick={() => send({ type: 'moveStep', action: selected, nodeId: String(s.id), by: 1 })}>↓</button>
                        <button className="btn btn--icon" aria-label={`Remove ${String(s.id)}`} onClick={() => send({ type: 'removeStep', action: selected, nodeId: String(s.id) })}>×</button>
                        {Object.entries(keys).map(([key, kind]) => {
                          const options = Object.keys(((kind === 'folder_port' ? draft.ports : draft.judgements) as { [k: string]: Json } | undefined) ?? {})
                          return (
                            <div key={key} className="ds-row"><span className="ds-key">{key}</span>
                              <select aria-label={`${String(s.id)} ${key === 'port' ? 'port' : key}`} value={String(config[key] ?? '')}
                                onChange={(e) => send({ type: 'setStepConfig', action: selected, nodeId: String(s.id), key, value: e.target.value })}>
                                <option value="">choose a {kind === 'folder_port' ? 'port' : 'judgement'}</option>
                                {options.map((o) => <option key={o}>{o}</option>)}
                              </select></div>
                          )
                        })}
                      </li>
                    )
                  })}
                </ol>
                {steps.length === 0 && <p className="ds-muted">No steps yet. Open a part on the left and add it here.</p>}
                <button className="btn btn--icon" aria-label={`Remove action ${selected}`} onClick={() => dispatch({ type: 'removeAction', name: selected })}>Remove action</button>
              </div>
            )}
          </section>
        </main>
        <aside className="ds-col" aria-label="Problems">
          <h2>{validation.ok ? 'No problems' : `${validation.issues.length} problem${validation.issues.length === 1 ? '' : 's'}`}</h2>
          <ul className="ds-list">
            {validation.issues.map((i, n) => <li key={n}><code>{i.path}</code> {i.message}</li>)}
          </ul>
          <h2>Export check</h2>
          <ul className="ds-list" aria-label="Export check">
            {exports.map((c) => (
              <li key={c.framework} data-framework={c.framework}>
                {c.ok
                  ? <span>can export to: <strong>{c.framework}</strong></span>
                  : <span>not yet: <strong>{c.framework}</strong> because {c.reasons.map((r) => `${r.path}: ${r.message}`).join('; ')}</span>}
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </div>
    </FieldsContext.Provider>
  )
}

const CSS = `
.ds-root{display:flex;flex-direction:column;height:100vh;background:var(--bg-base);color:var(--text-primary);font-size:13px}
.ds-head{display:flex;align-items:center;gap:10px;padding:8px 14px;border-bottom:1px solid var(--border-subtle,#333)}
.ds-head h1{font-size:15px;margin:0}.ds-spacer{flex:1}
.ds-body{display:grid;grid-template-columns:320px 1fr 340px;flex:1;min-height:0}
.ds-col{overflow:auto;padding:12px;border-right:1px solid var(--border-subtle,#333)}
.ds-block{margin-bottom:16px}.ds-block h3,.ds-col h2{font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-tertiary)}
.ds-list{list-style:none;padding:0;margin:8px 0}.ds-list li{margin-bottom:6px}
.ds-part{background:none;border:0;color:inherit;cursor:pointer;text-align:left;padding:2px 0}
.ds-detail{padding:4px 0 8px 10px}.ds-muted{color:var(--text-tertiary)}
.ds-tag{font-size:10px;border:1px solid var(--border-subtle,#444);border-radius:8px;padding:0 6px;margin-left:4px}
.ds-tag--ok,.ds-tag--full{color:#34d399}.ds-tag--partial{color:#fbbf24}.ds-tag--missing{color:#9ca3af}
.ds-row{display:flex;gap:8px;align-items:center;margin:2px 0}.ds-key{color:var(--text-tertiary);min-width:110px}
.ds-nest{margin-left:12px}.ds-value{background:none;border:0;border-bottom:1px dashed #666;color:inherit;cursor:text}
.ds-input{background:var(--bg-overlay,#222);color:inherit;border:1px solid var(--border-subtle,#444);border-radius:4px;padding:2px 6px}
.ds-refusal{color:#f87171;margin:4px 0}.ds-tabs{display:flex;gap:4px;flex-wrap:wrap;margin-bottom:6px}
.ds-tab{background:none;border:1px solid var(--border-subtle,#444);color:inherit;border-radius:4px;padding:2px 8px;cursor:pointer}.ds-tab--on{background:var(--bg-overlay,#222)}
.ds-steps{padding-left:18px}
`
