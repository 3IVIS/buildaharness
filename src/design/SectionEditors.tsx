/**
 * Editors for the chat-assistant sections of a design: loops, memory, plans, goals, turn, commands and the mail decisions.
 * Thin views over design-sections.ts: every change is an action, a refused action says why next to the field, and what the
 * validator finds under a section is listed in it. One primary button per section (add, or add stage); everything else is a
 * click on the value or an icon.
 */
import { useState } from 'react'
import type React from 'react'
import type { DesignAction, DesignState, Json } from './design-state'
import { featuresOfKind, mailboxPorts, offByDefaultSettings, optInSwitches, persistedStores, restorableDecisions, stageUseOptions } from './design-sections'
import type { MailDecisionOperation } from './design-sections'
import { AddByName, Choice, Editable, FeaturePicker, OptionalChoice, strings } from './controls'
import { issuesUnder } from './design-state'
import type { DesignIssue } from '@buildaharness/flow-spec/design'

type Send = (a: DesignAction) => void
type Obj = { [k: string]: Json }
const isObj = (v: Json | undefined): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const keysOf = (v: Json | undefined): string[] => (isObj(v) ? Object.keys(v) : [])
const asNumber = (v: Json | undefined): Json | undefined => (v === undefined ? undefined : typeof v === 'number' ? v : Number.isFinite(Number(v)) ? Number(v) : String(v))
const Row = ({ k, children }: { k: string; children: React.ReactNode }) => <div className="ds-row"><span className="ds-key">{k}</span>{children}</div>
const Remove = ({ label, onClick }: { label: string; onClick: () => void }) => <button className="btn btn--icon" aria-label={label} onClick={onClick}>×</button>

/** What the validator finds under a section, listed in it. */
function Problems({ issues, prefix }: { issues: readonly DesignIssue[]; prefix: string }) {
  const here = issuesUnder(issues, prefix)
  if (here.length === 0) return null
  return <ul className="ds-list" aria-label={`Problems in ${prefix}`}>{here.map((i, n) => <li key={n} className="ds-refusal"><code>{i.path}</code> {i.message}</li>)}</ul>
}

interface Props { state: DesignState; send: Send; issues: readonly DesignIssue[] }
const draftOf = (state: DesignState) => state.draft

/** A boolean or a switch feature: off, on, or while a switch is on. */
function OnOrFeature({ label, value, options, none = 'off', onPick }: { label: string; value: Json | undefined; options: string[]; none?: string; onPick: (v: boolean | string | undefined) => void }) {
  const current = value === undefined ? '' : value === true ? '@on' : value === false ? '@off' : String(value)
  return (
    <select aria-label={label} value={current} onChange={(e) => { const v = e.target.value; onPick(v === '' ? undefined : v === '@on' ? true : v === '@off' ? false : v) }}>
      <option value="">{none}</option>
      <option value="@on">always on</option>
      {current !== '' && current !== '@on' && current !== '@off' && !options.includes(current) && <option>{current}</option>}
      {options.map((o) => <option key={o} value={o}>while {o} is on</option>)}
    </select>
  )
}

// ---- loops --------------------------------------------------------------------------------

function LoopEditor({ name, loop, state, send }: { name: string; loop: Obj; state: DesignState; send: Send }) {
  const d = draftOf(state)
  const label = (f: string) => `loops.${name}.${f}`
  const set = (field: string, value: Json | undefined) => send({ type: 'setLoop', name, field: field as never, value })
  const gate = isObj(loop.gate) ? loop.gate : undefined
  const guards = isObj(loop.guards) ? loop.guards : undefined
  const pause = isObj(loop.pause) ? loop.pause.records : undefined
  return (
    <div className="ds-fields">
      <Row k="description"><Editable label={label('description')} value={loop.description} onCommit={(v) => set('description', v)} /></Row>
      <Row k="system"><Editable label={label('system')} value={loop.system} onCommit={(v) => v !== undefined && set('system', v)} /></Row>
      <Row k="max_steps"><Editable label={label('max_steps')} value={loop.max_steps} onCommit={(v) => set('max_steps', asNumber(v))} /></Row>
      <FeaturePicker label={label('tools')} chosen={strings(loop.tools)} options={keysOf(d.tools)} onToggle={(t) => send({ type: 'toggleLoopTool', name, tool: t })} />
      <Row k="gate">
        <select aria-label={label('gate')} value={gate === undefined ? '' : gate.control_state === undefined ? '@default' : gate.control_state === true ? '@on' : gate.control_state === false ? '@off' : String(gate.control_state)}
          onChange={(e) => { const v = e.target.value; set('gate', v === '' ? undefined : v === '@default' ? null : v === '@on' ? true : v === '@off' ? false : v) }}>
          <option value="">no gate</option>
          <option value="@default">gate (control state on)</option>
          <option value="@on">control state always on</option>
          <option value="@off">control state off</option>
          {featuresOfKind(d, 'switch').map((f) => <option key={f} value={f}>control state while {f} is on</option>)}
        </select>
      </Row>
      <Row k="out of steps"><OptionalChoice label={label('on_out_of_steps')} value={guards?.on_out_of_steps} options={['summarize', 'escalate']} none="summarize (default)" onPick={(v) => set('on_out_of_steps', v)} /></Row>
      <Row k="pause store"><OptionalChoice label={label('pause')} value={pause} options={persistedStores(d)} none="none" onPick={(v) => set('pause', v)} /></Row>
    </div>
  )
}

export function LoopsSection({ state, send, issues }: Props) {
  const loops = isObj(state.draft.loops) ? state.draft.loops : {}
  return (
    <section className="ds-block" aria-label="Loops">
      <h3>Loops</h3>
      {Object.entries(loops).map(([name, loop]) => isObj(loop) && (
        <details key={name} open={issuesUnder(issues, `loops.${name}`).length > 0}>
          <summary>{name}<Remove label={`Remove loop ${name}`} onClick={() => send({ type: 'removeLoop', name })} /></summary>
          <LoopEditor name={name} loop={loop} state={state} send={send} />
          <Problems issues={issues} prefix={`loops.${name}`} />
        </details>
      ))}
      <AddByName placeholder="New loop name" state={state} onAdd={send} make={(name) => ({ type: 'addLoop', name })} />
    </section>
  )
}

// ---- memory, plans, goals ----------------------------------------------------------------

/** The write mode as one choice: the app's default, a fixed mode, or a mode feature a person switches. */
function WriteMode({ memory, state, send }: { memory: Obj; state: DesignState; send: Send }) {
  const feature = typeof memory.write_mode_feature === 'string' ? memory.write_mode_feature : undefined
  const mode = typeof memory.write_mode === 'string' ? memory.write_mode : undefined
  const value = feature ? `feature:${feature}` : (mode ?? '')
  const features = featuresOfKind(state.draft, 'mode')
  return (
    <select aria-label="memory.write_mode" value={value} onChange={(e) => {
      const v = e.target.value
      if (v.startsWith('feature:')) send({ type: 'setMemory', field: 'write_mode_feature', value: v.slice(8) })
      else send({ type: 'setMemory', field: 'write_mode', value: v === '' ? undefined : v })
    }}>
      <option value="">staged (default)</option>
      <option value="auto">auto</option><option value="staged">staged</option><option value="user_only">user_only</option>
      {features.map((f) => <option key={f} value={`feature:${f}`}>set by the feature {f}</option>)}
    </select>
  )
}

export function MemorySection({ state, send, issues }: Props) {
  const d = state.draft
  const m = isObj(d.memory) ? d.memory : undefined
  const set = (field: string, value: Json | undefined) => send({ type: 'setMemory', field: field as never, value })
  const digest = isObj(m?.digest) ? m!.digest.feature : undefined
  const reviewer = isObj(m?.reviewer) ? m!.reviewer : undefined
  const switches = featuresOfKind(d, 'switch')
  return (
    <section className="ds-block" aria-label="Memory">
      <h3>Memory {m && <Remove label="Remove memory" onClick={() => send({ type: 'removeMemory' })} />}</h3>
      {m ? (
        <div className="ds-fields">
          <Row k="store"><Choice label="memory.store" value={m.store} options={persistedStores(d)} onPick={(v) => set('store', v)} /></Row>
          <Row k="write mode"><WriteMode memory={m} state={state} send={send} /></Row>
          <Row k="write gate"><OnOrFeature label="memory.write_gate" value={m.write_gate} options={switches} onPick={(v) => set('write_gate', v)} /></Row>
          <Row k="audit log"><OnOrFeature label="memory.audit_log" value={m.audit_log} options={switches} onPick={(v) => set('audit_log', v)} /></Row>
          <Row k="budget chars"><Editable label="memory.budget_chars" value={m.budget_chars} onCommit={(v) => set('budget_chars', asNumber(v))} /></Row>
          <Row k="digest"><OptionalChoice label="memory.digest" value={digest} options={optInSwitches(d)} none="off" onPick={(v) => set('digest', v)} /></Row>
          <Row k="reviewer"><OptionalChoice label="memory.reviewer" value={reviewer?.feature} options={optInSwitches(d)} none="off" onPick={(v) => set('reviewer', v)} /></Row>
          {reviewer && <Row k="reviewer every"><Editable label="memory.reviewer.every" value={reviewer.every} onCommit={(v) => set('reviewer_every', asNumber(v))} /></Row>}
          <Problems issues={issues} prefix="memory" />
        </div>
      ) : (
        <button className="btn" onClick={() => send({ type: 'addMemory' })}>Add memory</button>
      )}
    </section>
  )
}

export function PlansSection({ state, send, issues }: Props) {
  const d = state.draft
  const p = isObj(d.plans) ? d.plans : undefined
  const set = (field: string, value: Json | undefined) => send({ type: 'setPlans', field: field as never, value })
  return (
    <section className="ds-block" aria-label="Plans">
      <h3>Plans {p && <Remove label="Remove plans" onClick={() => send({ type: 'removePlans' })} />}</h3>
      {p ? (
        <div className="ds-fields">
          <Row k="store"><Choice label="plans.store" value={p.store} options={persistedStores(d)} onPick={(v) => set('store', v)} /></Row>
          <Row k="feature"><OptionalChoice label="plans.feature" value={p.feature} options={featuresOfKind(d, 'switch', 'mode')} none="always on" onPick={(v) => set('feature', v)} /></Row>
          <Row k="max tasks"><Editable label="plans.max_tasks" value={p.max_tasks} onCommit={(v) => set('max_tasks', asNumber(v))} /></Row>
          <Problems issues={issues} prefix="plans" />
        </div>
      ) : (
        <button className="btn" onClick={() => send({ type: 'addPlans' })}>Add plans</button>
      )}
    </section>
  )
}

export function GoalsSection({ state, send, issues }: Props) {
  const d = state.draft
  const g = isObj(d.goals) ? d.goals : undefined
  const set = (field: string, value: Json | undefined) => send({ type: 'setGoals', field: field as never, value })
  return (
    <section className="ds-block" aria-label="Goals">
      <h3>Goals {g && <Remove label="Remove goals" onClick={() => send({ type: 'removeGoals' })} />}</h3>
      {g ? (
        <div className="ds-fields">
          <Row k="store"><Choice label="goals.store" value={g.store} options={persistedStores(d)} onPick={(v) => set('store', v)} /></Row>
          <Row k="feature"><OptionalChoice label="goals.feature" value={g.feature} options={featuresOfKind(d, 'switch')} none="always on" onPick={(v) => set('feature', v)} /></Row>
          <Problems issues={issues} prefix="goals" />
        </div>
      ) : (
        <button className="btn" onClick={() => send({ type: 'addGoals' })}>Add goals</button>
      )}
    </section>
  )
}

// ---- turn ---------------------------------------------------------------------------------

function TurnEditor({ name, turn, state, send, issues }: { name: string; turn: Obj; state: DesignState; send: Send; issues: readonly DesignIssue[] }) {
  const d = state.draft
  const [use, setUse] = useState('')
  const label = (f: string) => `turn.${name}.${f}`
  const set = (field: string, value: Json | undefined) => send({ type: 'setTurn', name, field: field as never, value })
  const classifier = isObj(turn.classifier) ? turn.classifier : undefined
  const audit = isObj(turn.audit) ? turn.audit : undefined
  const stages = Array.isArray(turn.stages) ? turn.stages.filter(isObj) : []
  const options = stageUseOptions(d)
  const chosen = use || options[0]!
  return (
    <div className="ds-fields">
      <Row k="description"><Editable label={label('description')} value={turn.description} onCommit={(v) => set('description', v)} /></Row>
      <Row k="classifier"><input type="checkbox" aria-label={label('classifier')} checked={!!classifier} onChange={(e) => set('classifier', e.target.checked ? true : undefined)} /></Row>
      {classifier && (
        <>
          <Row k="  system"><Editable label={label('classifier.system')} value={classifier.system} onCommit={(v) => v !== undefined && set('classifier_system', v)} /></Row>
          <Row k="  intents"><Editable label={label('classifier.intents')} value={classifier.intents} onCommit={(v) => set('classifier_intents', v)} /></Row>
        </>
      )}
      <Row k="reply audit"><input type="checkbox" aria-label={label('audit')} checked={!!audit} onChange={(e) => set('audit', e.target.checked ? true : undefined)} /></Row>
      {audit && (
        <>
          <Row k="  audit prompt"><Editable label={label('audit.audit_prompt')} value={audit.audit_prompt} onCommit={(v) => v !== undefined && set('audit_prompt', v)} /></Row>
          <Row k="  responds prompt"><Editable label={label('audit.responds_prompt')} value={audit.responds_prompt} onCommit={(v) => v !== undefined && set('audit_responds_prompt', v)} /></Row>
          <Row k="  feature"><OptionalChoice label={label('audit.feature')} value={audit.feature} options={featuresOfKind(d, 'switch')} none="always runs" onPick={(v) => set('audit_feature', v)} /></Row>
        </>
      )}
      <ol className="ds-steps" aria-label={`Stages of ${name}`}>
        {stages.map((s, i) => {
          const id = String(s.id)
          const useNow = String(s.use)
          return (
            <li key={id} data-stage={id}>
              <span className="ds-key">{id}</span>
              <Choice label={`turn.${name}.stages.${id}.use`} value={useNow} options={options} onPick={(v) => send({ type: 'setTurnStage', turn: name, id, field: 'use', value: v })} />
              <span className="ds-key">pauses</span>
              <Editable label={`turn.${name}.stages.${id}.pauses`} value={s.pauses ?? []} onCommit={(v) => send({ type: 'setTurnStage', turn: name, id, field: 'pauses', value: v })} />
              <button className="btn btn--icon" aria-label={`Move ${id} up`} disabled={i === 0} onClick={() => send({ type: 'moveTurnStage', turn: name, id, by: -1 })}>↑</button>
              <button className="btn btn--icon" aria-label={`Move ${id} down`} disabled={i === stages.length - 1} onClick={() => send({ type: 'moveTurnStage', turn: name, id, by: 1 })}>↓</button>
              <Remove label={`Remove stage ${id}`} onClick={() => send({ type: 'removeTurnStage', turn: name, id })} />
            </li>
          )
        })}
      </ol>
      <div className="ds-row">
        <select aria-label={`Stage to add to ${name}`} value={chosen} onChange={(e) => setUse(e.target.value)}>{options.map((o) => <option key={o}>{o}</option>)}</select>
        <button className="btn" onClick={() => send({ type: 'addTurnStage', turn: name, use: chosen })}>Add stage</button>
        <AddByName placeholder={`New app stage of ${name}`} state={state} onAdd={send} make={(n) => ({ type: 'addTurnStage', turn: name, use: `app:${n}` })} />
      </div>
      <Problems issues={issues} prefix={`turn.${name}`} />
    </div>
  )
}

export function TurnSection({ state, send, issues }: Props) {
  const turns = isObj(state.draft.turn) ? state.draft.turn : {}
  return (
    <section className="ds-block" aria-label="Turn">
      <h3>Turn</h3>
      {Object.entries(turns).map(([name, turn]) => isObj(turn) && (
        <details key={name} open>
          <summary>{name}<Remove label={`Remove turn ${name}`} onClick={() => send({ type: 'removeTurn', name })} /></summary>
          <TurnEditor name={name} turn={turn} state={state} send={send} issues={issues} />
        </details>
      ))}
      <AddByName placeholder="New turn name" state={state} onAdd={send} make={(name) => ({ type: 'addTurn', name })} />
    </section>
  )
}

// ---- commands -----------------------------------------------------------------------------

function CommandRowEditor({ row, surfaces, send }: { row: Obj; surfaces: string[]; send: Send }) {
  const name = String(row.name)
  const label = (f: string) => `commands.${name}.${f}`
  const set = (field: string, value: Json | undefined) => send({ type: 'setCommand', name, field: field as never, value })
  return (
    <div className="ds-fields">
      <Row k="usage"><Editable label={label('usage')} value={row.usage} onCommit={(v) => v !== undefined && set('usage', v)} /></Row>
      <Row k="description"><Editable label={label('description')} value={row.description} onCommit={(v) => v !== undefined && set('description', v)} /></Row>
      <Row k="aliases"><Editable label={label('aliases')} value={row.aliases ?? []} onCommit={(v) => set('aliases', v)} /></Row>
      <Row k="surfaces">
        <select aria-label={label('surfaces')} value={String(row.surfaces)} onChange={(e) => set('surfaces', e.target.value)}>
          <option value="both">both</option>
          {surfaces.map((s) => <option key={s} value={`${s}-only`}>{s} only</option>)}
        </select>
      </Row>
      {row.surfaces !== 'both' && <Row k="reason"><Editable label={label('reason')} value={row.reason} onCommit={(v) => set('reason', v)} /></Row>}
    </div>
  )
}

function ProviderEditor({ provider, send }: { provider: Obj; send: Send }) {
  const id = String(provider.id)
  const label = (f: string) => `commands.providers.${id}.${f}`
  const set = (field: string, value: Json | undefined) => send({ type: 'setProvider', id, field: field as never, value })
  const text = (field: string) => (v: Json | undefined) => v !== undefined && set(field, v)
  return (
    <div className="ds-fields">
      <Row k="name"><Editable label={label('name')} value={provider.name} onCommit={text('name')} /></Row>
      <Row k="blurb"><Editable label={label('blurb')} value={provider.blurb} onCommit={text('blurb')} /></Row>
      <Row k="key prefix"><Editable label={label('key_prefix')} value={provider.key_prefix} onCommit={text('key_prefix')} /></Row>
      <Row k="wrong message"><Editable label={label('wrong_message')} value={provider.wrong_message} onCommit={text('wrong_message')} /></Row>
      <Row k="steps"><Editable label={label('steps')} value={provider.steps} onCommit={(v) => v !== undefined && set('steps', v)} /></Row>
      <Row k="check address"><Editable label={label('test_url')} value={isObj(provider.test) ? provider.test.url : undefined} onCommit={(v) => set('test_url', v)} /></Row>
    </div>
  )
}

export function CommandsSection({ state, send, issues }: Props) {
  const d = state.draft
  const c = isObj(d.commands) ? d.commands : undefined
  const surfaces = strings(c?.surfaces)
  const rows = c && Array.isArray(c.table) ? c.table.filter(isObj) : []
  const providers = c && Array.isArray(c.providers) ? c.providers.filter(isObj) : []
  const firstRun = c && isObj(c.first_run) ? c.first_run : undefined
  const settings = keysOf(d.settings)
  const secrets = settings.filter((k) => isObj(d.settings) && isObj(d.settings[k]) && (d.settings[k] as Obj).secret === true)
  const setC = (field: string, value: Json | undefined) => send({ type: 'setCommands', field: field as never, value })
  return (
    <section className="ds-block" aria-label="Commands">
      <h3>Commands {c && <Remove label="Remove commands" onClick={() => send({ type: 'removeCommands' })} />}</h3>
      {c ? (
        <div className="ds-fields">
          <Row k="surfaces"><Editable label="commands.surfaces" value={surfaces} onCommit={(v) => v !== undefined && setC('surfaces', v)} /></Row>
          {rows.map((row) => (
            <details key={String(row.name)}>
              <summary>{String(row.name)} <span className="ds-muted">{String(row.surfaces)}</span>
                <Remove label={`Remove command ${String(row.name)}`} onClick={() => send({ type: 'removeCommand', name: String(row.name) })} /></summary>
              <CommandRowEditor row={row} surfaces={surfaces} send={send} />
            </details>
          ))}
          <AddByName placeholder="New command" state={state} onAdd={send} make={(name) => ({ type: 'addCommand', name })} />
          <div className="ds-key">providers</div>
          {providers.map((p) => (
            <details key={String(p.id)}>
              <summary>{String(p.id)}<Remove label={`Remove provider ${String(p.id)}`} onClick={() => send({ type: 'removeProvider', id: String(p.id) })} /></summary>
              <ProviderEditor provider={p} send={send} />
            </details>
          ))}
          <AddByName placeholder="New provider id" state={state} onAdd={send} make={(id) => ({ type: 'addProvider', id })} />
          <Row k="first run"><input type="checkbox" aria-label="commands.first_run" checked={!!firstRun} onChange={(e) => setC('first_run', e.target.checked ? true : undefined)} /></Row>
          {firstRun && (
            <>
              <Row k="  backend setting"><Choice label="commands.first_run.backend_setting" value={firstRun.backend_setting} options={settings} onPick={(v) => setC('backend_setting', v)} /></Row>
              <Row k="  key setting"><Choice label="commands.first_run.key_setting" value={firstRun.key_setting} options={secrets} onPick={(v) => setC('key_setting', v)} /></Row>
              <Row k="  app name"><Editable label="commands.first_run.app_name" value={isObj(firstRun.copy) ? firstRun.copy.app_name : undefined} onCommit={(v) => v !== undefined && setC('app_name', v)} /></Row>
              <Row k="  key attempts"><Editable label="commands.first_run.max_key_attempts" value={firstRun.max_key_attempts} onCommit={(v) => setC('max_key_attempts', asNumber(v))} /></Row>
            </>
          )}
          <Row k="terms version"><Editable label="commands.consent.version" value={isObj(c.consent) ? c.consent.version : undefined} onCommit={(v) => setC('consent', v)} /></Row>
          <Problems issues={issues} prefix="commands" />
        </div>
      ) : (
        <button className="btn" onClick={() => send({ type: 'addCommands' })}>Add commands</button>
      )}
    </section>
  )
}

// ---- mail decisions -----------------------------------------------------------------------

export const MAIL_OPERATIONS = ['send', 'organise', 'junk_move', 'restore'] as const
export const isMailOperation = (v: Json | undefined): v is MailDecisionOperation => (MAIL_OPERATIONS as readonly Json[]).includes(v as Json)

/** A mail decision: the mailbox it acts on, and the limits that belong to its operation. */
export function MailDecisionEditor({ name, decision, state, send }: { name: string; decision: Obj; state: DesignState; send: Send }) {
  const d = state.draft
  const label = (f: string) => `decisions.${name}.${f}`
  const set = (field: string, value: Json | undefined) => send({ type: 'setMailDecision', name, field: field as never, value })
  const op = decision.operation
  return (
    <div className="ds-fields">
      {op !== 'restore' && <Row k="port"><Choice label={label('port')} value={decision.port} options={mailboxPorts(d)} onPick={(v) => set('port', v)} /></Row>}
      {op === 'send' && (
        <>
          <Row k="send_setting"><Choice label={label('send_setting')} value={decision.send_setting} options={offByDefaultSettings(d)} onPick={(v) => set('send_setting', v)} /></Row>
          <Row k="delay_seconds"><Editable label={label('delay_seconds')} value={decision.delay_seconds} onCommit={(v) => set('delay_seconds', asNumber(v))} /></Row>
        </>
      )}
      {(op === 'organise' || op === 'junk_move') && (
        <>
          <Row k="ceiling"><Editable label={label('ceiling')} value={decision.ceiling} onCommit={(v) => set('ceiling', asNumber(v))} /></Row>
          <Row k="irreversible"><input type="checkbox" aria-label={label('irreversible')} checked={decision.irreversible === true} onChange={(e) => set('irreversible', e.target.checked)} /></Row>
        </>
      )}
      {op === 'restore' && (
        <Row k="of">
          {restorableDecisions(d).map((n) => {
            const now = (Array.isArray(decision.of) ? decision.of : decision.of === undefined ? [] : [decision.of]).filter((x): x is string => typeof x === 'string')
            const on = now.includes(n)
            // one name stays a string (what a design always said); two or more become a list; the last one cannot be switched off
            const toggle = () => {
              const next = on ? now.filter((x) => x !== n) : [...now, n]
              if (next.length > 0) set('of', next.length === 1 ? next[0]! : next)
            }
            return (
              <label key={n} className="ds-check">
                <input type="checkbox" aria-label={`${label('of')}.${n}`} checked={on} onChange={toggle} /> {n}
              </label>
            )
          })}
        </Row>
      )}
    </div>
  )
}
