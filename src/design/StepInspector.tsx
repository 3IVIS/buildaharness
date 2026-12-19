/**
 * The inspector for the box chosen on the app map: what the step does in plain words, what it is set to, where a control
 * acts on it, and the few things a person does to a step (move it earlier or later, remove it). Edits go through the same
 * design actions as the form below, so the map and the form never disagree.
 */
import { useEffect, useRef } from 'react'
import type { AppFacts, Chosen, FactBox } from '../studio/app-facts'
import type { DesignAction, Json } from './design-state'


const isObj = (v: Json | undefined): v is { [k: string]: Json } => typeof v === 'object' && v !== null && !Array.isArray(v)
const show = (v: Json): string => (typeof v === 'string' ? v : JSON.stringify(v))

export type { Chosen }

/** A setting of the chosen step that a person can change here: a choice from the design (`options`) or free text (no options). */
export interface InspectorField { key: string; noun: string; current: string; options?: string[]; optional: boolean }
/** One input a step takes from the flow: where it comes from now, and the state keys it could come from. */
export interface InspectorInput { key: string; required: boolean; current: string; options: string[] }

export function findBox(map: AppFacts, chosen: Chosen | null): FactBox | null {
  if (!chosen) return null
  return map.lanes.find((l) => l.action === chosen.action)?.boxes.find((b) => b.id === chosen.boxId) ?? null
}

export function StepInspector({ map, chosen, nodeOf, send, onClose, fields = [], inputs = [], ownClose = true }: {
  /** The inputs the step takes from the flow, to say where each comes from. */
  inputs?: InspectorInput[]
  /** False when the inspector is inside a popup that has its own Close. */
  ownClose?: boolean
  /** The settings of this step that can be changed here; the others are shown, not editable. */
  fields?: InspectorField[]
  map: AppFacts
  chosen: Chosen | null
  /** The design's node for the chosen box (for what it is set to). */
  nodeOf: (action: string, id: string) => { [k: string]: Json } | undefined
  send: (a: DesignAction) => void
  onClose: () => void
}) {
  const box = findBox(map, chosen)
  const shown = useRef<HTMLElement>(null)
  const id = chosen ? `${chosen.action}/${chosen.boxId}` : ''
  // the map area scrolls; bring the inspector into view when a box is chosen
  useEffect(() => { if (id) shown.current?.scrollIntoView?.({ block: 'nearest' }) }, [id])
  if (!chosen || !box) return null
  const node = nodeOf(chosen.action, chosen.boxId)
  const config = node && isObj(node.config) ? node.config : {}
  const editable = box.kind === 'step' || box.kind === 'decision'
  // what is set, then what the part takes that is not set yet (a step added a moment ago has none of its settings)
  const shownKeys = [...Object.keys(config), ...fields.map((f) => f.key).filter((k) => !(k in config))]
  return (
    <aside className="inspector" aria-label="About this step" ref={shown}>
      <div className="inspector__head">
        <h3 className="inspector__title">{box.title}</h3>
        {ownClose && <button type="button" className="btn btn--quiet" onClick={onClose}>Close</button>}
      </div>
      <p className="ds-muted">In the “{chosen.action}” action.</p>
      {box.kind === 'start' && <p>Where this action begins. What the person gives it arrives here.</p>}
      {box.kind === 'end' && <p>Where this action ends. What it hands back is what the person sees.</p>}
      {box.kind === 'decision' && <p>A question with a yes and a no. Each answer goes its own way, and both meet again later.</p>}
      {box.detail && <p>{box.detail}</p>}
      {box.marks.length > 0 && (
        <>
          <h4>Controls that act here</h4>
          <ul className="inspector__marks">{box.marks.map((m, i) => <li key={i} className={`map-mark map-mark--${m.kind}`}>{m.text}</li>)}</ul>
        </>
      )}
      {shownKeys.length > 0 && (
        <>
          <h4>It is set to</h4>
          <dl className="inspector__config">
            {shownKeys.map((k) => {
              const v = config[k]
              const f = fields.find((x) => x.key === k)
              if (!f) return (<div key={k}><dt>{k}</dt><dd>{show(v as Json)}</dd></div>)
              const change = (value: string): void => send({ type: 'setStepConfig', action: chosen.action, nodeId: box.id, key: k, value })
              return (
                <div key={k}>
                  <dt><label htmlFor={`setting-${k}`}>{k}</label></dt>
                  <dd>
                    {f.options ? (
                      <select id={`setting-${k}`} aria-label={`Setting: ${k}`} value={f.current} onChange={(e) => change(e.target.value)}>
                        <option value="">{f.optional ? 'none' : `choose a ${f.noun}`}</option>
                        {f.current !== '' && !f.options.includes(f.current) && <option>{f.current}</option>}
                        {f.options.map((o) => <option key={o}>{o}</option>)}
                      </select>
                    ) : (
                      <input id={`setting-${k}`} aria-label={`Setting: ${k}`} value={f.current} onChange={(e) => change(e.target.value)} />
                    )}
                  </dd>
                </div>
              )
            })}
          </dl>
        </>
      )}
      {inputs.length > 0 && (
        <>
          <h4>It takes</h4>
          <dl className="inspector__config">
            {inputs.map((i) => (
              <div key={i.key}>
                <dt><label htmlFor={`input-${i.key}`}>{i.key}{i.required ? ' (needed)' : ''}</label></dt>
                <dd>
                  <select id={`input-${i.key}`} aria-label={`Input: ${i.key}`} value={i.current} onChange={(e) => send({ type: 'wireInput', action: chosen.action, nodeId: box.id, key: i.key, stateKey: e.target.value === '' ? undefined : e.target.value })}>
                    <option value="">{i.required ? 'choose where it comes from' : 'not connected'}</option>
                    {i.current !== '' && !i.options.includes(i.current) && <option>{i.current}</option>}
                    {i.options.map((o) => <option key={o}>{o}</option>)}
                  </select>
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
      {editable && box.kind === 'step' && (
        <div className="inspector__actions">
          <button type="button" className="btn btn--secondary" onClick={() => send({ type: 'moveStep', action: chosen.action, nodeId: box.id, by: -1 })}>Move earlier</button>
          <button type="button" className="btn btn--secondary" onClick={() => send({ type: 'moveStep', action: chosen.action, nodeId: box.id, by: 1 })}>Move later</button>
          <button type="button" className="btn btn--danger" onClick={() => { send({ type: 'removeStep', action: chosen.action, nodeId: box.id }); onClose() }}>Remove this step</button>
        </div>
      )}
    </aside>
  )
}
