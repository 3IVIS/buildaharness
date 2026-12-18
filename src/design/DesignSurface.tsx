/**
 * The design surface: a thin view over design-state.ts. Left: the parts catalogue. Middle: the design (click a value to
 * edit it). Right: the problems the validator finds, live. One primary button per section; everything else is a click on
 * the thing itself or an icon.
 */
import type React from 'react'
import { createContext, useContext, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import type { PartCatalogue } from '@buildaharness/flow-spec/design'
import partsFile from '@buildaharness/nodes/parts.json'
import {
  booleanSettings, convertValue, FEATURE_KINDS, featureIds, HARNESS_CLASSES, stepConfigOptional, stepConfigOptions, TOOL_EFFECTS, designFileName, designReducer, describeParts, exportChecks, expectedEqualsKind, explainRefusal, fieldChoices, FRAMEWORKS, initialState,
  issuesUnder, listChoices, parseCondition, parseDesignFile, parseFlowTree, partApproval, serialiseDesign, stateKeys, stepConfigKeys, validateDraft, valueKind,
} from './design-state'
import { HANDOFF_EVENT, handOffFlow, takeHandedOffCases, takeHandedOffDesign } from '../studio/handoff'
import { CasesPanel } from '../studio/CasesPanel'
import { SidePanel } from '../studio/SidePanel'
import { WholeAppCanvas, type AppEdits } from '../components/whole-app/WholeAppCanvas'
import { PartsPalette } from '../components/whole-app/PartsPalette'
import { AppMenu, type MenuEntry } from '../components/whole-app/AppMenu'
import { explainProblems, problemMarks } from './problems'
import { availableKeys, nodesBefore, stepIo, typesAgree, wiredKey } from './wiring'
import { indexAfter, indexByX, mainLine, movesBetween } from '../components/whole-app/edit-ops'
import { AskForChange } from '../studio/AskForChange'
import { AppMapView } from '../studio/AppMapView'
import { StepInspector, type Chosen, type InspectorField, type InspectorInput } from './StepInspector'
import { buildAppMap } from '../studio/app-map'
import { whatCouldGoWrong } from '../studio/risks'
import { studioOnly } from '../studio/mode'
import type { MailDecisionOperation } from './design-sections'
import type { DesignAction, DesignState, Draft, FeatureKind, Json, MailboxList, PartSummary, Place, TreeItem } from './design-state'

import { CommandsSection, GoalsSection, LoopsSection, MailDecisionEditor, MemorySection, PlansSection, TurnSection, isMailOperation } from './SectionEditors'
import { AddByName, Choice, Disclosure, Editable, FeaturePicker, OptionalChoice, strings } from './controls'

const catalogue = partsFile as unknown as PartCatalogue

type Dispatch = (a: DesignAction) => void
const isObj = (v: Json | undefined): v is { [k: string]: Json } => typeof v === 'object' && v !== null && !Array.isArray(v)

/** What Fields needs from the surface: the design (for choices) and where to send changes. */
const FieldsContext = createContext<{ state: DesignState; cat: PartCatalogue; send: Dispatch } | null>(null)

const isScalar = (v: Json): boolean => v === null || typeof v !== 'object'

/** The `properties` of a schema: each property is a small object with a remove icon; a name box adds one. */
function SchemaProperties({ value, path }: { value: { [k: string]: Json }; path: (string | number)[] }) {
  const ctx = useContext(FieldsContext)!
  return (
    <div className="ds-nest">
      {Object.entries(value).map(([name, v]) => (
        <Disclosure key={name} summary={<>{name} <span className="ds-muted">{isObj(v) ? String(v.type ?? '') : ''}</span></>} removeLabel={`Remove property ${path.join('.')}.${name}`} onRemove={() => ctx.send({ type: 'remove', path: [...path, name] })}>
          {isObj(v) && <Fields value={v} path={[...path, name]} />}
        </Disclosure>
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
        if (listChoices(ctx.state.draft, at)) return <ListPicker key={key} path={at} value={v} />
        if (/^decisions\.[^.]+\.plan\.where\.equals$/.test(label)) return <TypedEquals key={key} decision={at[1] as string} value={v} path={at} />
        if (Array.isArray(v) && !v.every(isScalar)) {
          return (
            <div key={key}>
              <div className="ds-key">
                {key}
                <button className="btn btn--icon" aria-label={`Add item to ${label}`} onClick={() => send({ type: 'append', path: at, value: v[v.length - 1] ?? {} })}>+</button>
              </div>
              <div className="ds-nest">
                {v.map((item, i) => (
                  <Disclosure key={i} summary={`${key} ${i + 1}`} removeLabel={`Remove ${label}.${i}`} onRemove={() => send({ type: 'remove', path: [...at, i] })}>
                    {isObj(item) ? <Fields value={item} path={[...at, i]} /> : <Editable label={`${label}.${i}`} value={item} onCommit={(n) => change([...at, i], n)} />}
                  </Disclosure>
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
      {path.length === 2 && path[0] === 'ports' && value.kind === 'folder' && !('extractors' in value) && <ListPicker path={[...path, 'extractors']} value={[]} />}
    </div>
  )
}

/** A list of names chosen from the design or a fixed set, as checkboxes. Nothing is typed, so a name cannot be misspelt. */
function ListPicker({ path, value }: { path: (string | number)[]; value: Json }) {
  const ctx = useContext(FieldsContext)!
  const options = listChoices(ctx.state.draft, path) ?? []
  const chosen = Array.isArray(value) ? value.map(String) : []
  const label = path.join('.')
  if (options.length === 0 && chosen.length === 0) return null
  const toggle = (o: string): DesignAction =>
    path[0] === 'model' ? { type: 'toggleBackend', backend: o } : { type: 'toggleExtractor', port: String(path[1]), extractor: o }
  return (
    <div className="ds-row" role="group" aria-label={label}>
      <span className="ds-key">{String(path[path.length - 1])}</span>
      {[...new Set([...options, ...chosen])].map((o) => (
        <label key={o}><input type="checkbox" aria-label={`${label}: ${o}`} checked={chosen.includes(o)} onChange={() => ctx.send(toggle(o))} /> {o}</label>
      ))}
    </div>
  )
}

/** The value a move plan compares with: its type is chosen, so "true" the word and true the flag are never confused. */
function TypedEquals({ decision, value, path }: { decision: string; value: Json; path: (string | number)[] }) {
  const ctx = useContext(FieldsContext)!
  const label = path.join('.')
  const kind = valueKind(value)
  const expected = expectedEqualsKind(ctx.state.draft, decision)
  const set = (v: Json) => ctx.send({ type: 'set', path, value: v })
  return (
    <div className="ds-row">
      <span className="ds-key">equals</span>
      <select aria-label={`${label} type`} value={kind} onChange={(e) => ctx.send({ type: 'setEqualsKind', decision, kind: e.target.value as 'string' | 'number' | 'boolean' })}>
        <option>string</option><option>number</option><option>boolean</option>
      </select>
      {kind === 'boolean' ? (
        <input type="checkbox" aria-label={label} checked={value === true} onChange={(e) => set(e.target.checked)} />
      ) : kind === 'number' ? (
        <input type="number" className="ds-input" aria-label={label} value={String(value)} onChange={(e) => { if (e.target.value !== '' && Number.isFinite(Number(e.target.value))) set(Number(e.target.value)) }} />
      ) : (
        <Editable label={label} value={String(value ?? '')} onCommit={(next) => set(convertValue(next, 'string'))} />
      )}
      {expected && expected !== kind && <span className="ds-refusal" role="alert">The compared field is a {expected}.</span>}
    </div>
  )
}

const placeOf = (key: string): Place | undefined => {
  const at = key.lastIndexOf(':')
  return at < 0 ? undefined : { condition: key.slice(0, at), side: key.slice(at + 1) === 'no' ? 'no' : 'yes' }
}

/** The items of one side of a condition anywhere in a tree, or undefined. */
function listIn(items: TreeItem[], place: Place): TreeItem[] | undefined {
  for (const item of items) {
    if (item.kind !== 'condition') continue
    if (String(item.node.id) === place.condition) return item[place.side]
    const found = listIn(item.yes, place) ?? listIn(item.no, place)
    if (found) return found
  }
  return undefined
}

/** Every place an item can be added or moved to, with a name a person can read. */
function placesOf(items: TreeItem[], out: { key: string; label: string }[] = [], prefix = ''): { key: string; label: string }[] {
  for (const item of items) {
    if (item.kind !== 'condition') continue
    const id = String(item.node.id)
    out.push({ key: `${id}:yes`, label: `${prefix}${id}: if true` }, { key: `${id}:no`, label: `${prefix}${id}: otherwise` })
    placesOf(item.yes, out, `${prefix}${id} > `)
    placesOf(item.no, out, `${prefix}${id} > `)
  }
  return out
}

const idsInside = (item: TreeItem): string[] => (item.kind === 'condition' ? [String(item.node.id), ...[...item.yes, ...item.no].flatMap(idsInside)] : [])

type Flow = { action: string; actionValue: Json | undefined; cat: PartCatalogue; draft: { [k: string]: Json }; send: Dispatch; addTo: string; setAddTo: (k: string) => void }

/** The ordered tree of a flow: steps in a list, a condition as a block with its two sides. */
function FlowEditor({ items, place, ...flow }: { items: TreeItem[]; place: Place | undefined } & Flow) {
  const { action, cat, draft, send, addTo, setAddTo } = flow
  const tree = isObj(flow.actionValue) ? parseFlowTree(flow.actionValue.flow) : null
  const places = tree ? placesOf(tree.main) : []
  const where = place ? `${place.condition} ${place.side === 'yes' ? 'if true' : 'otherwise'}` : 'main line'
  return (
    <>
      <ol className="ds-steps" aria-label={`Steps, ${where}`}>
        {items.map((item) => {
          const id = String(item.node.id)
          const blocked = idsInside(item)
          const moves = [{ key: 'main', label: 'main line' }, ...places.filter((p) => !blocked.includes(p.key.slice(0, p.key.lastIndexOf(':'))))]
          const controls = (
            <>
              <button className="btn btn--icon" aria-label={`Move ${id} up`} onClick={() => send({ type: 'moveStep', action, nodeId: id, by: -1 })}>↑</button>
              <button className="btn btn--icon" aria-label={`Move ${id} down`} onClick={() => send({ type: 'moveStep', action, nodeId: id, by: 1 })}>↓</button>
              <select aria-label={`Move ${id} to`} value="" onChange={(e) => { if (e.target.value) send({ type: 'moveStepInto', action, nodeId: id, into: placeOf(e.target.value) }) }}>
                <option value="">move to</option>
                {moves.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
              </select>
              <button className="btn btn--icon" aria-label={`Remove ${id}`} title={item.kind === 'condition' ? 'Removes the condition and everything inside it' : 'Remove'} onClick={() => send({ type: 'removeStep', action, nodeId: id })}>×</button>
            </>
          )
          if (item.kind === 'condition') {
            return (
              <li key={id} className="ds-cond">
                <strong>{id}</strong> <span className="ds-muted">if</span> <ConditionEditor action={action} node={item.node} flow={flow.actionValue} send={send} />
                {controls}
                {(['yes', 'no'] as const).map((side) => (
                  <div key={side} className="ds-nest" role="group" aria-label={`${id} ${side === 'yes' ? 'if true' : 'otherwise'}`}>
                    <div className="ds-key">
                      {side === 'yes' ? 'if true' : 'otherwise'}
                      <button className="btn btn--icon" aria-label={`Add condition to ${id} ${side}`} onClick={() => send({ type: 'addCondition', action, into: { condition: id, side } })}>+ if</button>
                      <button className="btn btn--icon" aria-label={`Add steps to ${id} ${side}`} aria-pressed={addTo === `${id}:${side}`} onClick={() => setAddTo(`${id}:${side}`)}>+ part</button>
                    </div>
                    <FlowEditor {...flow} items={item[side]} place={{ condition: id, side }} />
                  </div>
                ))}
              </li>
            )
          }
          const part = (cat.parts as readonly (typeof cat.parts)[number][]).find((p) => p.id === item.node.node_id)
          const op = isObj(item.node.config) ? String(item.node.config.operation ?? '') : ''
          const keys = part ? stepConfigKeys(part, op) : {}
          const config = isObj(item.node.config) ? item.node.config : {}
          return (
            <li key={id}>
              <strong>{id}</strong> <span className="ds-muted">{String(item.node.node_id ?? item.node.type)}{op ? ` / ${op}` : ''}</span>
              {controls}
              {Object.entries(keys).map(([key, kind]) => {
                const label = `${id} ${key === 'port' ? 'port' : key}`
                const change = (value: string): void => send({ type: 'setStepConfig', action, nodeId: id, key, value })
                const options = stepConfigOptions(draft, keys, config, key)
                if (!options) {
                  // free text: a title; the checks name what is wrong
                  return (
                    <div key={key} className="ds-row"><span className="ds-key">{key}</span>
                      <input aria-label={label} value={String(config[key] ?? '')} onChange={(e) => change(e.target.value)} /></div>
                  )
                }
                const current = String(config[key] ?? '')
                const optional = part ? stepConfigOptional(part, op, key) : false
                const noun = kind === 'folder_port' ? 'port' : kind === 'setting' ? 'setting' : kind === 'judgement' ? 'judgement' : 'field'
                return (
                  <div key={key} className="ds-row"><span className="ds-key">{key}</span>
                    <select aria-label={label} value={current} onChange={(e) => change(e.target.value)}>
                      <option value="">{optional ? 'none' : `choose a ${noun}`}</option>
                      {current !== '' && !options.includes(current) && <option>{current}</option>}
                      {options.map((o) => <option key={o}>{o}</option>)}
                    </select></div>
                )
              })}
            </li>
          )
        })}
      </ol>
      {items.length === 0 && <p className="ds-muted">{place ? 'Empty: this side does nothing.' : 'No steps yet. Open a part on the left and add it here.'}</p>}
      {!place && (
        <div className="ds-row">
          <button className="btn" aria-label="Add condition to main line" onClick={() => send({ type: 'addCondition', action })}>Add condition</button>
          <select aria-label="Add steps to" value={addTo} onChange={(e) => setAddTo(e.target.value)}>
            <option value="main">Add parts to: main line</option>
            {places.map((p) => <option key={p.key} value={p.key}>Add parts to: {p.label}</option>)}
          </select>
        </div>
      )}
    </>
  )
}

/** What a condition tests: a state key, `is` or `is not`, and a value of the key's type. The expression text is built, not typed. */
function ConditionEditor({ action, node, flow, send }: { action: string; node: { [k: string]: Json }; flow: Json | undefined; send: Dispatch }) {
  const branch = Array.isArray(node.branches) ? node.branches[0] : undefined
  const parsed = isObj(branch) && isObj(branch.condition) ? parseCondition(branch.condition.expr) : null
  const keys = stateKeys(flow)
  const id = String(node.id)
  if (!parsed) return <span className="ds-refusal">{isObj(branch) && isObj(branch.condition) ? String(branch.condition.expr ?? '') : 'no condition'}</span>
  const type = keys.find((k) => k.key === parsed.key)?.type
  const set = (next: Partial<typeof parsed>) => send({ type: 'setCondition', action, nodeId: id, ...parsed, ...next })
  const retype = (key: string) => {
    const t = keys.find((k) => k.key === key)?.type
    set({ key, value: t === 'boolean' ? true : t === 'number' || t === 'integer' ? 0 : '' })
  }
  return (
    <>
      <select aria-label={`${id} key`} value={parsed.key} onChange={(e) => retype(e.target.value)}>
        {!keys.some((k) => k.key === parsed.key) && <option>{parsed.key}</option>}
        {keys.map((k) => <option key={k.key}>{k.key}</option>)}
      </select>
      <select aria-label={`${id} operator`} value={parsed.op} onChange={(e) => set({ op: e.target.value as '==' | '!=' })}>
        <option value="==">is</option><option value="!=">is not</option>
      </select>
      {type === 'boolean' ? (
        <select aria-label={`${id} value`} value={String(parsed.value)} onChange={(e) => set({ value: e.target.value === 'true' })}>
          <option>true</option><option>false</option>
        </select>
      ) : type === 'number' || type === 'integer' ? (
        <input className="ds-input" type="number" aria-label={`${id} value`} defaultValue={String(parsed.value)} key={String(parsed.value)}
          onBlur={(e) => { if (e.target.value !== '' && Number.isFinite(Number(e.target.value))) set({ value: Number(e.target.value) }) }} />
      ) : (
        <input className="ds-input" aria-label={`${id} value`} defaultValue={String(parsed.value)} key={String(parsed.value)} onBlur={(e) => set({ value: e.target.value })} />
      )}
    </>
  )
}

/** The action's input fields: each is also a key of the flow's state, which a condition can test. */
function InputFields({ action, actionValue, send, state }: { action: string; actionValue: Json | undefined; send: Dispatch; state: DesignState }) {
  const [type, setType] = useState<'string' | 'boolean' | 'number' | 'integer'>('string')
  const keys = stateKeys(actionValue)
  return (
    <div className="ds-row" aria-label="Input fields">
      <span className="ds-key">inputs</span>
      {keys.map((k) => <span key={k.key} className="ds-tag">{k.key}: {k.type}</span>)}
      <select aria-label="New input type" value={type} onChange={(e) => setType(e.target.value as typeof type)}>
        <option>string</option><option>boolean</option><option>number</option><option>integer</option>
      </select>
      <AddByName placeholder="New input field" state={state} onAdd={send} make={(name) => ({ type: 'addActionInput', action, name, valueType: type })} />
    </div>
  )
}

/** One feature: click a value to edit it; the fields shown follow its kind. */
function FeatureEditor({ feature }: { feature: { [k: string]: Json } }) {
  const { state, send } = useContext(FieldsContext)!
  const id = String(feature.id)
  const label = (f: string) => `features.${id}.${f}`
  const set = (field: string, value: Json | undefined) => send({ type: 'setFeature', id, field: field as never, value })
  const kind = String(feature.kind) as FeatureKind
  const num = (field: string) => (v: Json | undefined) => set(field, v === undefined ? undefined : typeof v === 'number' ? v : Number.isFinite(Number(v)) ? Number(v) : String(v))
  return (
    <div className="ds-fields">
      <div className="ds-row"><span className="ds-key">description</span><Editable label={label('description')} value={feature.description} onCommit={(v) => set('description', v)} /></div>
      <div className="ds-row"><span className="ds-key">kind</span>
        <select aria-label={label('kind')} value={kind} onChange={(e) => send({ type: 'setFeatureKind', id, kind: e.target.value as FeatureKind })}>
          {FEATURE_KINDS.map((k) => <option key={k}>{k}</option>)}
        </select></div>
      <div className="ds-row"><span className="ds-key">default</span>
        {kind === 'switch' ? (
          <input type="checkbox" aria-label={label('default')} checked={feature.default === true} onChange={(e) => set('default', e.target.checked)} />
        ) : kind === 'mode' ? (
          <Choice label={label('default')} value={feature.default} options={strings(feature.choices)} onPick={(v) => set('default', v)} />
        ) : (
          <Editable label={label('default')} value={feature.default} onCommit={num('default')} />
        )}</div>
      {kind === 'mode' && <div className="ds-row"><span className="ds-key">choices</span><Editable label={label('choices')} value={feature.choices ?? []} onCommit={(v) => set('choices', v)} /></div>}
      {kind === 'budget' && (
        <>
          <div className="ds-row"><span className="ds-key">min</span><Editable label={label('min')} value={feature.min} onCommit={num('min')} /></div>
          <div className="ds-row"><span className="ds-key">max</span><Editable label={label('max')} value={feature.max} onCommit={num('max')} /></div>
          <div className="ds-row"><span className="ds-key">integer</span>
            <input type="checkbox" aria-label={label('integer')} checked={feature.integer === true} onChange={(e) => set('integer', e.target.checked)} /></div>
        </>
      )}
      <div className="ds-row"><span className="ds-key">who</span>
        <select aria-label={label('who')} value={String(feature.who)} onChange={(e) => set('who', e.target.value)}><option>user</option><option>operator</option></select></div>
      <FeaturePicker label={label('requires')} chosen={strings(feature.requires)} options={featureIds(state.draft).filter((x) => x !== id)} onToggle={(o) => send({ type: 'toggleFeatureRequires', id, requires: o })} />
      <div className="ds-row"><span className="ds-key">caution</span><Editable label={label('caution')} value={feature.caution} onCommit={(v) => set('caution', v)} /></div>
      <div className="ds-row"><span className="ds-key">locked</span>
        <input type="checkbox" aria-label={label('locked')} checked={feature.locked === true} onChange={(e) => set('locked', e.target.checked)} /></div>
      <div className="ds-row"><span className="ds-key">env</span><Editable label={label('env')} value={feature.env} onCommit={(v) => set('env', v)} /></div>
    </div>
  )
}

/** A tool the model may call: effect, class, output, the feature that enables it, and the decision that stages it. */
function ToolEditor({ name, tool }: { name: string; tool: { [k: string]: Json } }) {
  const { state, send } = useContext(FieldsContext)!
  const label = (f: string) => `tools.${name}.${f}`
  const set = (field: string, value: Json | undefined) => send({ type: 'setTool', name, field: field as never, value })
  const decisions = isObj(state.draft.decisions) ? Object.keys(state.draft.decisions) : []
  const stage = isObj(tool.stage) ? tool.stage.decision : undefined
  return (
    <div className="ds-fields">
      <div className="ds-row"><span className="ds-key">description</span><Editable label={label('description')} value={tool.description} onCommit={(v) => set('description', v)} /></div>
      <div className="ds-row"><span className="ds-key">effect</span><Choice label={label('effect')} value={tool.effect} options={[...TOOL_EFFECTS]} onPick={(v) => set('effect', v)} /></div>
      <div className="ds-row"><span className="ds-key">harness_class</span><Choice label={label('harness_class')} value={tool.harness_class} options={[...HARNESS_CLASSES]} onPick={(v) => set('harness_class', v)} /></div>
      <div className="ds-row"><span className="ds-key">output</span><OptionalChoice label={label('output')} value={tool.output} options={['data', 'untrusted']} none="data (default)" onPick={(v) => set('output', v)} /></div>
      <div className="ds-row"><span className="ds-key">enabled_by</span><OptionalChoice label={label('enabled_by')} value={tool.enabled_by} options={featureIds(state.draft)} none="always" onPick={(v) => set('enabled_by', v)} /></div>
      <div className="ds-row"><span className="ds-key">stage</span><OptionalChoice label={label('stage')} value={stage} options={decisions} none="no approval" onPick={(v) => set('stage', v)} /></div>
    </div>
  )
}

/** A hand-written action: description, stop, the features it needs, and the properties it takes and gives. */
function CustomActionEditor({ name, value }: { name: string; value: { [k: string]: Json } }) {
  const { state, send } = useContext(FieldsContext)!
  const label = (f: string) => `custom_actions.${name}.${f}`
  const schema = (key: 'input' | 'output') => {
    const v = value[key]
    return isObj(v) && isObj(v.properties) ? v.properties : {}
  }
  return (
    <div className="ds-fields">
      <div className="ds-row"><span className="ds-key">description</span><Editable label={label('description')} value={value.description} onCommit={(v) => send({ type: 'setCustomAction', name, field: 'description', value: v })} /></div>
      <div className="ds-row"><span className="ds-key">stop</span>
        <select aria-label={label('stop')} value={String(value.stop ?? 'none')} onChange={(e) => send({ type: 'setCustomAction', name, field: 'stop', value: e.target.value })}>
          <option>none</option><option>soft</option><option>hard</option></select></div>
      <FeaturePicker label={label('needs_features')} chosen={strings(value.needs_features)} options={featureIds(state.draft)} onToggle={(o) => send({ type: 'toggleNeedsFeature', section: 'custom_actions', name, feature: o })} />
      {(['input', 'output'] as const).map((key) => (
        <div key={key}><div className="ds-key">{key}</div><SchemaProperties value={schema(key)} path={['custom_actions', name, key, 'properties']} /></div>
      ))}
    </div>
  )
}

/** A mailbox port: route and read setting are chosen, the two exclusion lists are chips, the limits are numbers. */
function MailboxEditor({ name, port }: { name: string; port: { [k: string]: Json } }) {
  const { state, send } = useContext(FieldsContext)!
  const label = (f: string) => `ports.${name}.${f}`
  const setField = (field: string, value: Json | undefined) => send({ type: 'setMailbox', port: name, field: field as never, value })
  const number = (field: string) => (v: Json | undefined) => setField(field, v === undefined ? undefined : typeof v === 'number' ? v : Number.isFinite(Number(v)) ? Number(v) : String(v))
  return (
    <div className="ds-fields">
      <div className="ds-row"><span className="ds-key">route</span><Choice label={label('route')} value={port.route} options={['imap', 'apple_mail', 'gmail', 'graph']} onPick={(v) => setField('route', v)} /></div>
      <div className="ds-row"><span className="ds-key">read_setting</span><Choice label={label('read_setting')} value={port.read_setting} options={booleanSettings(state.draft)} onPick={(v) => setField('read_setting', v)} /></div>
      {(['exclude_folders', 'exclude_senders'] as MailboxList[]).map((list) => (
        <div key={list} className="ds-row" role="group" aria-label={label(list)}>
          <span className="ds-key">{list}</span>
          {strings(port[list]).map((item) => (
            <span key={item} className="ds-tag">{item}
              <button className="btn btn--icon" aria-label={`Remove ${item} from ${label(list)}`} onClick={() => send({ type: 'removeMailboxExclude', port: name, list, value: item })}>×</button></span>
          ))}
          <AddByName placeholder={`Add to ${label(list)}`} state={state} onAdd={send} make={(value) => ({ type: 'addMailboxExclude', port: name, list, value })} />
        </div>
      ))}
      <div className="ds-row"><span className="ds-key">folder</span><Editable label={label('folder')} value={port.folder} onCommit={(v) => setField('folder', v)} /></div>
      <div className="ds-row"><span className="ds-key">window_days</span><Editable label={label('window_days')} value={port.window_days} onCommit={number('window_days')} /></div>
      <div className="ds-row"><span className="ds-key">maxThreads</span><Editable label={label('maxThreads')} value={port.maxThreads} onCommit={number('maxThreads')} /></div>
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

const NO_FAILURES: Record<string, string[]> = {}

export function DesignSurface({ catalogueOverride, startWith, layout = 'classic', canvasPaused = false }: { catalogueOverride?: PartCatalogue; /** `canvas`: the whole app on the canvas, one row of controls above it, and the form, the cases and a step's settings as popups. */ layout?: 'classic' | 'canvas'; /** The flow editor has the canvas for now (its popup is open), so the whole-app view steps aside and gives the canvas back. */ canvasPaused?: boolean; /** A design (and its cases) to open when nothing was handed over: the first page shows a real example, not an empty form. */ startWith?: { design: unknown; cases: { name: string; text: string }[] } } = {}) {
  const cat = catalogueOverride ?? catalogue
  const [state, dispatch] = useReducer(designReducer, undefined, () => initialState((takeHandedOffDesign() ?? startWith?.design) as Draft | undefined))
  const [cases, setCases] = useState(() => { const handed = takeHandedOffCases(); return handed.length > 0 ? handed : state.draft === startWith?.design ? startWith.cases : [] })
  const [message, setMessage] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const parts = useMemo(() => describeParts(cat), [cat])
  const validation = useMemo(() => validateDraft(state.draft, cat), [state.draft, cat])
  const draft = state.draft
  const appMap = useMemo(() => buildAppMap(draft, parts, whatCouldGoWrong(draft, cat)), [draft, parts, cat])
  const [chosen, setChosen] = useState<Chosen | null>(null)
  /** Which panel beside the design is showing: the cases first, because that is where a person checks what they changed. */
  const [dockTab, setDockTab] = useState<'cases' | 'ask' | 'export'>('cases')
  /** The design as it was before the last change asked for in words, so it can be put back. */
  const [before, setBefore] = useState<Draft | null>(null)
  /** The less common parts of the design (features, tools, folders, records and the rest) sit behind one heading, so the common ones come first. */
  const [advanced, setAdvanced] = useState(false)
  // a design handed over while this view is already open (from the Build panel) replaces the one on the page
  useEffect(() => {
    const on = (): void => {
      const handed = takeHandedOffDesign()
      if (!handed) return
      dispatch({ type: 'load', draft: handed as Draft })
      setCases(takeHandedOffCases())
      setChosen(null)
      setBefore(null)
    }
    window.addEventListener(HANDOFF_EVENT, on)
    return () => window.removeEventListener(HANDOFF_EVENT, on)
  }, [])
  const inspectorFields = useMemo((): InspectorField[] => {
    if (!chosen) return []
    const act = isObj(draft.actions) ? draft.actions[chosen.action] : undefined
    const flow = isObj(act) ? act.flow : undefined
    const node = (isObj(flow) && Array.isArray(flow.nodes) ? flow.nodes : []).find((x) => isObj(x) && x.id === chosen.boxId)
    if (!isObj(node)) return []
    const part = (cat.parts as readonly { id: string }[]).find((p) => p.id === node.node_id) as Parameters<typeof stepConfigKeys>[0] | undefined
    const config = isObj(node.config) ? node.config : {}
    const op = String(config.operation ?? '')
    if (!part) return []
    const keys = stepConfigKeys(part, op)
    return Object.entries(keys).map(([key, kind]) => ({
      key, current: String(config[key] ?? ''), optional: stepConfigOptional(part, op, key),
      noun: kind === 'folder_port' ? 'port' : kind === 'setting' ? 'setting' : kind === 'judgement' ? 'judgement' : 'field',
      ...(stepConfigOptions(draft, keys, config, key) ? { options: stepConfigOptions(draft, keys, config, key)! } : {}),
    }))
  }, [chosen, draft, cat])
  const inspectorInputs = useMemo((): InspectorInput[] => {
    if (!chosen) return []
    const act = isObj(draft.actions) ? draft.actions[chosen.action] : undefined
    const flow = isObj(act) ? act.flow : undefined
    const tree = parseFlowTree(flow)
    if (!isObj(flow) || !tree) return []
    const node = (Array.isArray(flow.nodes) ? flow.nodes : []).find((x) => isObj(x) && x.id === chosen.boxId)
    if (!isObj(node) || node.type !== 'registered_node') return []
    const part = (cat.parts as readonly { id: string }[]).find((p) => p.id === node.node_id) as Parameters<typeof stepIo>[0] | undefined
    const before = nodesBefore(tree, chosen.boxId)
    if (!part || !before) return []
    const mapped = isObj(node.input_map) ? node.input_map : {}
    const keys = availableKeys(flow, before)
    return stepIo(part, String((isObj(node.config) ? node.config.operation : '') ?? '')).inputs.map((i) => ({
      key: i.name, required: i.required, current: wiredKey(mapped[i.name]) ?? '',
      options: keys.filter((k) => typesAgree(k.type, i.type)).map((k) => k.key),
    }))
  }, [chosen, draft, cat])
  /** The action a person asked to add a step to from the map: the parts list says so until a part is chosen. */
  const [adding, setAdding] = useState<string | null>(null)
  /** In the canvas layout: which popup is open. */
  const [popup, setPopup] = useState<'settings' | 'cases' | null>(null)
  /** Failing cases by action from the last run; dropped when the design changes, because they no longer describe it. */
  const [failing, setFailing] = useState<{ for: Draft; byAction: Record<string, string[]> } | null>(null)
  const actions = isObj(draft.actions) ? draft.actions : {}
  const selected = state.selectedAction && actions[state.selectedAction] ? state.selectedAction : null
  const selectedAction = selected ? actions[selected] : undefined
  const tree = useMemo(() => (isObj(selectedAction) ? parseFlowTree(selectedAction.flow) : null), [selectedAction])
  /** Where the next part from the catalogue goes: `main`, or `<condition>:yes` / `<condition>:no`. */
  const [addTo, setAddTo] = useState('main')
  const addPlace = placeOf(addTo)
  const canAddHere = !!tree && (addPlace === undefined || !!listIn(tree.main, addPlace))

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

  const [decisionKind, setDecisionKind] = useState<'move' | 'undo' | MailDecisionOperation>('move')
  const [featureKind, setFeatureKind] = useState<FeatureKind>('switch')
  const featureEntries = Array.isArray(draft.features) ? draft.features.filter(isObj) : []
  const exports = useMemo(() => exportChecks(state.draft, cat), [state.draft, cat])
  const chosenExports = Array.isArray(draft.exports) ? draft.exports : []

  const section = (key: string, title: string, make: (n: string) => DesignAction, placeholder: string, extra?: React.ReactNode) => {
    const value = draft[key]
    return (
      <section className="ds-block" aria-label={title}>
        <h3>{title}</h3>
        {isObj(value) && Object.entries(value).map(([name, v]) => (
          <Disclosure key={name} summary={name} open={issuesUnder(validation.issues, `${key}.${name}`).length > 0} removeLabel={`Remove ${name}`} onRemove={() => dispatch(key === 'tools' ? { type: 'removeTool', name } : key === 'custom_actions' ? { type: 'removeCustomAction', name } : { type: 'remove', path: [key, name] })}>
            {isObj(v) && key === 'decisions' && typeof v.part === 'string' && (
              <p className="ds-muted">Approval kind of {v.part.split('@')[0]}: {partApproval(cat, v.part) ?? 'unknown part'}; this decision needs {String(v.needs)}.</p>
            )}
            {isObj(v) && key === 'ports' && v.kind === 'mailbox' ? <MailboxEditor name={name} port={v} />
              : isObj(v) && key === 'decisions' && isMailOperation(v.operation) ? <MailDecisionEditor name={name} decision={v} state={state} send={send} />
              : isObj(v) && key === 'tools' ? <ToolEditor name={name} tool={v} />
              : isObj(v) && key === 'custom_actions' ? <CustomActionEditor name={name} value={v} />
              : isObj(v) && <Fields value={v} path={[key, name]} />}
          </Disclosure>
        ))}
        <AddByName placeholder={placeholder} state={state} onAdd={send} make={make} />
        {extra}
      </section>
    )
  }

  const catalogueEl = (
        <Catalogue parts={parts} canAdd={!!selected && canAddHere} onAdd={(p, op) => {
          const part = (cat.parts as readonly { id: string }[]).find((x) => x.id === p.id)
          if (part && selected) { send({ type: 'addStep', action: selected, part: part as never, operation: op, into: addPlace }); setAdding(null) }
        }} />
  )
  const formEl = (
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
                {isObj(selectedAction.flow) && (
                  <p><button className="btn btn--secondary" onClick={() => { setPopup(null); if (handOffFlow({ action: selected, flow: selectedAction.flow as Record<string, unknown>, design: draft as Record<string, unknown>, cases })) window.location.hash = '#canvas' }}>Edit this action's flow on the canvas</button></p>
                )}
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
                <FeaturePicker label={`actions.${selected}.needs_features`} chosen={strings(selectedAction.needs_features)} options={featureIds(draft)}
                  onToggle={(o) => send({ type: 'toggleNeedsFeature', section: 'actions', name: selected, feature: o })} />
                <div className="ds-row"><span className="ds-key">returns</span>
                  <Editable label="returns" value={selectedAction.returns ?? []} onCommit={(v) => send(v === undefined ? { type: 'remove', path: ['actions', selected, 'returns'] } : { type: 'set', path: ['actions', selected, 'returns'], value: v })} /></div>
                {tree ? (
                  <FlowEditor action={selected} actionValue={selectedAction} items={tree.main} place={undefined} cat={cat} draft={draft} send={send} addTo={addTo} setAddTo={setAddTo} />
                ) : (
                  <p className="ds-refusal">This flow has branches that do not join again, a loop or nodes the tree cannot show. It is not editable here; use the design file.</p>
                )}
                {tree && <InputFields action={selected} actionValue={selectedAction} send={send} state={state} />}
                <button className="btn btn--icon" aria-label={`Remove action ${selected}`} onClick={() => dispatch({ type: 'removeAction', name: selected })}>Remove action</button>
              </div>
            )}
          </section>
          <details className="ds-advanced" open={advanced} onToggle={(e) => setAdvanced(e.currentTarget.open)}>
            <summary>Advanced: features, tools, folders, records, judgements, decisions, loops, memory, exports{validation.issues.length > 0 ? ` (${validation.issues.length} to look at)` : ''}</summary>
            <section className="ds-block" aria-label="Features">
              <h3>Features</h3>
              {featureEntries.map((f) => (
                <Disclosure key={String(f.id)} summary={<>{String(f.id)} <span className="ds-muted">{String(f.kind)}</span></>} removeLabel={`Remove feature ${String(f.id)}`} onRemove={() => send({ type: 'removeFeature', id: String(f.id) })}>
                  <FeatureEditor feature={f} />
                </Disclosure>
              ))}
              <AddByName placeholder="New feature id" state={state} onAdd={send} make={(id) => ({ type: 'addFeature', id, kind: featureKind })} />
              <select aria-label="Feature kind" value={featureKind} onChange={(e) => setFeatureKind(e.target.value as FeatureKind)}>
                <option value="switch">switch (on or off)</option><option value="mode">mode (named choices)</option><option value="budget">budget (a number)</option>
              </select>
            </section>
            {section('tools', 'Tools', (name) => ({ type: 'addTool', name }), 'New tool name')}
            {section('ports', 'Ports', (name) => ({ type: 'addPort', name }), 'New folder port name',
              <>
                <AddByName placeholder="New extractor name" state={state} onAdd={send} make={(name) => ({ type: 'addExtractor', name })} />
                <AddByName placeholder="New mailbox name" state={state} onAdd={send} make={(name) => ({ type: 'addMailbox', name })} />
              </>)}
            {section('records', 'Records', (name) => ({ type: 'addRecords', name }), 'New records name')}
            {section('judgements', 'Judgements', (name) => ({ type: 'addJudgement', name }), 'New judgement name')}
            {section('decisions', 'Decisions', (name) => (decisionKind === 'move' || decisionKind === 'undo' ? { type: 'addDecision', name, operation: decisionKind } : { type: 'addMailDecision', name, operation: decisionKind }), 'New decision name',
              <select aria-label="Decision kind" value={decisionKind} onChange={(e) => setDecisionKind(e.target.value as typeof decisionKind)}>
                <option value="move">move (needs approval)</option><option value="undo">undo (of a move)</option>
                <option value="send">send (mail, needs approval)</option><option value="organise">organise (mail)</option>
                <option value="junk_move">junk_move (mail)</option><option value="restore">restore (puts mail back)</option>
              </select>)}
            {section('app_steps', 'App steps', (name) => ({ type: 'addAppStep', name }), 'New app step name')}
            {section('app_modules', 'App modules', (name) => ({ type: 'addAppModule', name }), 'New app module name')}
            {section('record_ops', 'Record operations', (name) => ({ type: 'addRecordOp', name }), 'New record operation name')}
            {section('custom_actions', 'Custom actions', (name) => ({ type: 'addCustomAction', name }), 'New custom action name')}
            <LoopsSection state={state} send={send} issues={validation.issues} />
            <MemorySection state={state} send={send} issues={validation.issues} />
            <PlansSection state={state} send={send} issues={validation.issues} />
            <GoalsSection state={state} send={send} issues={validation.issues} />
            <TurnSection state={state} send={send} issues={validation.issues} />
            <CommandsSection state={state} send={send} issues={validation.issues} />
            <section className="ds-block" aria-label="Exports">
              <h3>Exports</h3>
              {FRAMEWORKS.map((f) => (
                <label key={f} className="ds-row">
                  <input type="checkbox" checked={chosenExports.includes(f)} onChange={() => send({ type: 'toggleExport', framework: f })} /> {f}
                </label>
              ))}
            </section>
          </details>
        </main>
  )
  /** The problems found in the design, and the panels for checking and changing it. */
  const titleOfStep = (action: string, id: string): string => appMap.lanes.find((l) => l.action === action)?.boxes.find((b) => b.id === id)?.title ?? id
  const plainProblems = useMemo(() => explainProblems(validation.issues, draft, titleOfStep), [validation.issues, draft, appMap]) // eslint-disable-line react-hooks/exhaustive-deps
  const stepProblems = useMemo(() => problemMarks(plainProblems), [plainProblems])
  /** Opens a step's own settings: from a problem, this is "go and fix it". */
  const openStep = (action: string, node: string): void => { setPopup(null); dispatch({ type: 'selectAction', name: action }); setChosen({ action, boxId: node }) }
  const dockEl = (
 <>
          <h2>{validation.ok ? 'No problems' : `${validation.issues.length} problem${validation.issues.length === 1 ? '' : 's'}`}</h2>
          <ul className="ds-list ds-problems">
            {plainProblems.map((p, n) => (
              <li key={n}>
                {p.where && <strong className="ds-problems__where">{p.where}</strong>}
                <span className="ds-problems__what">{p.headline}</span>
                {p.next && <span className="ds-muted"> {p.next}</span>}
                {p.action && p.nodeId && <> <button type="button" className="btn btn--secondary ds-problems__open" onClick={() => openStep(p.action!, p.nodeId!)}>Open this step</button></>}
                <details className="ds-problems__detail"><summary>Technical detail</summary><code>{p.issue.path}</code> {p.issue.message}</details>
              </li>
            ))}
          </ul>
          <div className="dock-tabs" role="tablist" aria-label="Panels beside the design">
            {([['cases', 'Cases'], ['ask', 'Ask for a change'], ['export', 'Export check']] as const).map(([id, label]) => (
              <button key={id} type="button" role="tab" id={`dock-tab-${id}`} aria-selected={dockTab === id} aria-controls={`dock-panel-${id}`} className={dockTab === id ? 'dock-tab dock-tab--on' : 'dock-tab'} onClick={() => setDockTab(id)}>{label}</button>
            ))}
          </div>
          <div role="tabpanel" id="dock-panel-cases" aria-label="Cases panel" hidden={dockTab !== 'cases'}>
          <CasesPanel design={draft} cases={cases} valid={validation.ok} onFailures={(byAction) => setFailing({ for: draft, byAction })} onAdd={(added) => setCases((c) => [...c, ...added])} />
          </div>
          <div role="tabpanel" id="dock-panel-ask" aria-label="Ask for a change panel" hidden={dockTab !== 'ask'}>
          <AskForChange design={draft} onApply={(next) => { setBefore(draft); dispatch({ type: 'load', draft: next as Draft, dirty: true }) }} />
          {before && <p role="status">The design was changed. <button className="btn btn--secondary" onClick={() => { dispatch({ type: 'load', draft: before, dirty: true }); setBefore(null) }}>Put the previous design back</button></p>}
          </div>
          <div role="tabpanel" id="dock-panel-export" aria-label="Export panel" hidden={dockTab !== 'export'}>
          <ul className="ds-list" aria-label="Export check">
            {exports.map((c) => (
              <li key={c.framework} data-framework={c.framework}>
                {c.ok
                  ? <span>can export to: <strong>{c.framework}</strong></span>
                  : <span>not yet: <strong>{c.framework}</strong> because {c.reasons.map((r) => `${r.path}: ${r.message}`).join('; ')}</span>}
              </li>
            ))}
          </ul>
          </div>
 </>
  )
  const inspectorEl = (
        <StepInspector map={appMap} chosen={chosen} send={send} onClose={() => setChosen(null)} ownClose={layout !== 'canvas'} fields={inspectorFields} inputs={inspectorInputs}
          nodeOf={(action, id) => { const flow = isObj(actions[action]) ? (actions[action] as { [k: string]: Json }).flow : undefined; const nodes = isObj(flow) && Array.isArray(flow.nodes) ? flow.nodes : []; const n = nodes.find((x) => isObj(x) && x.id === id); return isObj(n) ? n : undefined }} />
  )

  /** What the canvas asks of the design: every edit goes through the design's own actions, and the canvas redraws from the result. */
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => {
    if (!note) return
    const t = window.setTimeout(() => setNote(null), 6000)
    return () => window.clearTimeout(t)
  }, [note])
  const editableActions = useMemo(() => new Set(Object.entries(isObj(draft.actions) ? draft.actions : {}).filter(([, a]) => isObj(a) && mainLine(a.flow) !== null).map(([n]) => n)), [draft])
  const titleOf = (action: string, id: string): string => appMap.lanes.find((l) => l.action === action)?.boxes.find((b) => b.id === id)?.title ?? id
  const canvasEdits: AppEdits = {
    editable: editableActions,
    onOpenStep: (action, node) => { dispatch({ type: 'selectAction', name: action }); setChosen({ action, boxId: node }) },
    onAddPart: (action, partId, operation) => {
      const target = action ?? selected ?? Object.keys(actions)[0]
      if (!target) return setNote('This app has no action yet. Add one in Settings, then add parts to it.')
      if (!editableActions.has(target)) return setNote(`The "${target}" action has branches that cannot be edited on the canvas. Add the step in Settings.`)
      const part = (cat.parts as readonly { id: string }[]).find((x) => x.id === partId)
      if (!part) return
      dispatch({ type: 'selectAction', name: target })
      const add: DesignAction = { type: 'addStep', action: target, part: part as never, operation, into: undefined }
      const worse = validateDraft(designReducer(state, add).draft, cat).issues.length > validation.issues.length
      send(add)
      setNote(`Added ${partId.replace('parts.', '')} (${operation}) to the end of "${target}". ${worse ? 'It needs setting up: press the new box, or open Check, to see what.' : 'Drag it to move it.'}`)
    },
    onReorder: (action, node, centres) => {
      const order = isObj(actions[action]) ? mainLine((actions[action] as { [k: string]: Json }).flow) : null
      const at = order ? order.indexOf(node) : -1
      if (!order || at < 0) return
      const to = indexByX(order, (id) => centres[id] ?? Number.POSITIVE_INFINITY, node, centres[node] ?? 0)
      const moves = movesBetween(at, to)
      for (const by of moves) send({ type: 'moveStep', action, nodeId: node, by })
      if (moves.length > 0) setNote(`Moved "${titleOf(action, node)}" ${moves[0] === 1 ? 'later' : 'earlier'} in "${action}".`)
    },
    onConnect: (action, source, target) => {
      const flow = isObj(actions[action]) ? (actions[action] as { [k: string]: Json }).flow : undefined
      const order = mainLine(flow)
      const input = parseFlowTree(flow)?.input.id
      if (!order || !source) return
      const to = indexAfter(order, source === input ? 'start' : source, target)
      if (to === null) return setNote('Those two steps are already joined that way.')
      for (const by of movesBetween(order.indexOf(target), to)) send({ type: 'moveStep', action, nodeId: target, by })
      setNote(`"${titleOf(action, target)}" now runs right after ${source === input ? 'the start' : `"${titleOf(action, source)}"`} in "${action}". Steps run in a line, so joining two steps puts one after the other.`)
    },
    onDelete: (action, node) => {
      const flow = isObj(actions[action]) ? (actions[action] as { [k: string]: Json }).flow : undefined
      const tree = parseFlowTree(flow)
      if (!tree) return setNote(`The "${action}" action has branches that cannot be edited on the canvas. Remove the step in Settings.`)
      if (node === tree.input.id || node === tree.output.id) return setNote('The start and the finish of an action stay.')
      send({ type: 'removeStep', action, nodeId: node })
      setChosen(null)
      setNote(`Removed "${titleOf(action, node)}" from "${action}".`)
    },
  }

  if (layout === 'canvas') {
    const closePopup = (): void => setPopup(null)
    const problems = validation.ok ? 'No problems' : `${validation.issues.length} problem${validation.issues.length === 1 ? '' : 's'}`
    // while a popup is open, the canvas and the bar behind it cannot be tabbed to or read aloud
    const behind = popup || chosen ? { inert: '' } : {}
    const menuEntries: MenuEntry[] = [
      { label: 'New app', onSelect: () => { if (!state.dirty || window.confirm('Discard the unsaved design?')) dispatch({ type: 'new' }) } },
      { label: 'Start from a ready-made app…', href: '#run' },
      { label: 'Describe an app in words…', href: '#build' },
      { label: 'Open a design file…', onSelect: () => fileInput.current?.click(), separated: true },
      { label: `Save ${designFileName(draft)}`, onSelect: save },
      { label: 'Compare versions', href: '#compare', separated: true },
      { label: 'Import an agent…', href: '#import' },
    ]
    return (
      <FieldsContext.Provider value={{ state, cat, send }}>
        <div className="ds-root ds-root--canvas">
          <style>{CSS}</style>
          <div className="home-behind" {...behind}>
            <header className="home-bar" aria-label="The studio">
              <a className="home-bar__brand" href="#start">buildaharness</a>
              <AppMenu title={`${draft.identity && isObj(draft.identity) && draft.identity.name ? String(draft.identity.name) : 'Untitled app'}${state.dirty ? ' (unsaved)' : ''}`} entries={menuEntries} />
              <select className="home-bar__action" aria-label="Action" value={selected ?? ''} onChange={(e) => dispatch({ type: 'selectAction', name: e.target.value })}>
                {Object.keys(actions).map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
              <span className="ds-spacer" />
              <button type="button" className={validation.ok ? 'btn btn--secondary' : 'btn btn--secondary home-bar__problems'} aria-label={validation.ok ? 'Check: no problems' : `Check: ${problems}`} onClick={() => setPopup('cases')}>{validation.ok ? 'Check' : `Check (${validation.issues.length})`}</button>
              <button type="button" className="btn btn--secondary" onClick={() => setPopup('settings')}>Settings</button>
            </header>
            <input ref={fileInput} type="file" accept=".json,application/json" hidden aria-label="Open design file"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void load(f); e.target.value = '' }} />
            {message && <div className="ds-refusal" role="alert">{message}</div>}
            <main className="home-canvas" aria-label="The canvas">
              <PartsPalette parts={parts} onAdd={(partId, operation) => canvasEdits.onAddPart(undefined, partId, operation)} />
              <div className="home-canvas__stage">
                {note && <p className="home-note" role="status">{note}</p>}
                {canvasPaused ? <p className="ds-muted home-canvas__paused">The flow editor has the canvas.</p> : <WholeAppCanvas draft={draft} map={appMap} failing={failing && failing.for === draft ? failing.byAction : NO_FAILURES} edits={canvasEdits} problems={stepProblems} />}
              </div>
            </main>
          </div>
          {popup === 'settings' && (
            <SidePanel title="Settings" wide onClose={closePopup}>
              <div className="ds-settings">
                <div className="ds-body ds-body--popup">
                  {catalogueEl}
                  {formEl}
                </div>
              </div>
            </SidePanel>
          )}
          {popup === 'cases' && (
            <SidePanel title="Check" onClose={closePopup}>
              <div className="ds-col ds-col--popup" aria-label="Problems">{dockEl}</div>
            </SidePanel>
          )}
          {chosen && !popup && (
            <SidePanel title="Step" onClose={() => setChosen(null)}>
              <div className="ds-col ds-col--popup">{inspectorEl}</div>
            </SidePanel>
          )}
        </div>
      </FieldsContext.Provider>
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
        {!studioOnly() && <a className="btn" href="#" aria-label="Back to the flow canvas">Canvas</a>}
        <a className="btn btn--secondary" href="#compare">Compare versions</a>
        <button className="btn" onClick={() => { if (!state.dirty || window.confirm('Discard the unsaved design?')) dispatch({ type: 'new' }) }}>New</button>
        <button className="btn" onClick={() => fileInput.current?.click()}>Open</button>
        <input ref={fileInput} type="file" accept=".json,application/json" hidden aria-label="Open design file"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void load(f); e.target.value = '' }} />
        <button className="btn btn--primary" onClick={save}>Save {designFileName(draft)}</button>
      </header>
      {message && <div className="ds-refusal" role="alert">{message}</div>}
      <div className="ds-mapband">
        <AppMapView map={appMap} selected={selected} onSelect={(name) => dispatch({ type: 'selectAction', name })} chosen={chosen} onChoose={setChosen} onAddStep={(name) => { dispatch({ type: 'selectAction', name }); setAdding(name); window.setTimeout(() => document.querySelector<HTMLInputElement>('input[aria-label="Filter parts"]')?.focus(), 0) }} failing={failing && failing.for === draft ? failing.byAction : {}} />
        {inspectorEl}
      </div>
      {adding && <p role="status" className="ds-adding">Choose a part from the list on the left to add it to the end of “{adding}”.</p>}
      <div className="ds-body">
        {catalogueEl}
        {formEl}
        <aside className="ds-col" aria-label="Problems">
          {dockEl}
        </aside>
      </div>
    </div>
    </FieldsContext.Provider>
  )
}

const CSS = `
.ds-root{--ds-ok:#047857;--ds-warn:#b45309;--ds-bad:#b91c1c;--ds-focus:#2563eb;display:flex;flex-direction:column;height:100vh;background:var(--bg-base);color:var(--text-primary);font-size:13px;overflow:auto}
@media (prefers-color-scheme:dark){.ds-root{--ds-ok:#34d399;--ds-warn:#fbbf24;--ds-bad:#f87171;--ds-focus:#60a5fa}}
:root[data-theme=dark] .ds-root{--ds-ok:#34d399;--ds-warn:#fbbf24;--ds-bad:#f87171;--ds-focus:#60a5fa}
:root[data-theme=light] .ds-root{--ds-ok:#047857;--ds-warn:#b45309;--ds-bad:#b91c1c;--ds-focus:#2563eb}
.ds-root *{box-sizing:border-box}
.ds-root :is(button,input,select,summary,a):focus-visible{outline:2px solid var(--ds-focus);outline-offset:1px}
.ds-head{display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:8px 14px;border-bottom:1px solid var(--border-subtle,#333)}
.ds-head h1{font-size:15px;margin:0}.ds-spacer{flex:1}
.ds-body{display:grid;grid-template-columns:minmax(220px,320px) minmax(0,1fr) minmax(220px,340px);flex:1;min-height:0}
.ds-col{overflow:auto;padding:12px;border-right:1px solid var(--border-subtle,#333);min-width:0;overflow-wrap:anywhere}
@media (max-width:900px){
.ds-body{grid-template-columns:minmax(0,1fr);flex:none;min-height:auto}
.ds-col{overflow:visible;border-right:0;border-bottom:1px solid var(--border-subtle,#333)}
.ds-key{min-width:0!important}
}
.ds-block{margin-bottom:16px}.ds-block h3,.ds-col h2{font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-tertiary)}
.ds-list{list-style:none;padding:0;margin:8px 0}.ds-list li{margin-bottom:6px}
.ds-part{display:block;width:100%;background:none;border:0;color:inherit;cursor:pointer;text-align:left;padding:4px 0}
.ds-detail{padding:4px 0 8px 10px}.ds-muted{color:var(--text-tertiary)}
.ds-tag{display:inline-block;font-size:10px;border:1px solid var(--border-subtle,#444);border-radius:8px;padding:0 6px;margin:1px 0 1px 4px}
.ds-tag--ok,.ds-tag--full{color:var(--ds-ok)}.ds-tag--partial{color:var(--ds-warn)}.ds-tag--missing{color:var(--text-tertiary)}
.ds-row{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:center;margin:2px 0}.ds-key{color:var(--text-tertiary);min-width:110px;flex-shrink:0}
.ds-nest{margin-left:12px;min-width:0}
.ds-value{background:none;border:0;border-bottom:1px dashed var(--text-tertiary,#666);color:inherit;cursor:text;font:inherit;text-align:left;max-width:100%;overflow-wrap:anywhere;padding:1px 2px}
.ds-value:hover{background:var(--bg-overlay,#222)}
.ds-input{background:var(--bg-overlay,#222);color:inherit;border:1px solid var(--border-subtle,#444);border-radius:4px;padding:2px 6px;font:inherit;max-width:100%}
.ds-root select{background:var(--bg-overlay,#222);color:inherit;border:1px solid var(--border-subtle,#444);border-radius:4px;padding:2px 4px;font:inherit;max-width:100%}
.ds-add{margin:4px 0}.ds-add .ds-input{width:100%;max-width:260px}
.ds-refusal{color:var(--ds-bad);margin:4px 0}.ds-tabs{display:flex;gap:4px;flex-wrap:wrap;margin-bottom:6px}
.ds-tab{background:none;border:1px solid var(--border-subtle,#444);color:inherit;border-radius:4px;padding:2px 8px;cursor:pointer}.ds-tab--on{background:var(--bg-overlay,#222)}
.ds-steps{padding-left:18px}.ds-steps>li{margin:4px 0}.ds-cond{border-left:2px solid var(--border-subtle,#444);padding-left:8px;margin:6px 0}
.ds-root summary{cursor:pointer}.ds-root details{margin:2px 0}
`
