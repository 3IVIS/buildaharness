/** Small controls shared by the design surface and its section editors. */
import type React from 'react'
import { useEffect, useRef, useState } from 'react'
import { explainRefusal } from './design-state'
import type { DesignAction, DesignState, Json } from './design-state'

/** A value that turns into an input when clicked and commits on Enter or blur. Lists are comma separated. */
export function Editable({ value, onCommit, label }: { value: Json | undefined; onCommit: (v: Json | undefined) => void; label: string }) {
  const [editing, setEditing] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const refocus = useRef(false)
  // After a keyboard commit or cancel the input unmounts; hand focus back to the value so the keyboard user keeps their place.
  useEffect(() => {
    if (!editing && refocus.current) { refocus.current = false; button.current?.focus() }
  }, [editing])
  const text = Array.isArray(value) ? value.join(', ') : value === undefined ? '' : String(value)
  if (!editing) {
    return (
      <button ref={button} className="ds-value" aria-label={`Edit ${label}`} onClick={() => setEditing(true)}>
        {text === '' ? <em>empty</em> : text}
      </button>
    )
  }
  const commit = (raw: string, byKey = false) => {
    refocus.current = byKey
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
      onKeyDown={(e) => { if (e.key === 'Enter') commit(e.currentTarget.value, true); if (e.key === 'Escape') { refocus.current = true; setEditing(false) } }}
    />
  )
}

/** A fixed or design-derived choice; a value that is not among the choices stays selectable so nothing is silently lost. */
export function Choice({ value, options, label, onPick }: { value: Json | undefined; options: string[]; label: string; onPick: (v: string) => void }) {
  const current = value === undefined ? '' : String(value)
  const all = current && !options.includes(current) ? [current, ...options] : options
  return (
    <select aria-label={label} value={current} onChange={(e) => onPick(e.target.value)}>
      {current === '' && <option value="">choose</option>}
      {all.map((o) => <option key={o}>{o}</option>)}
    </select>
  )
}

/** A disclosure with a remove icon beside it. The icon is not inside the summary: a control inside a summary is a control inside a control, which a screen reader cannot reach. */
export function Disclosure({ summary, removeLabel, onRemove, open, children }: { summary: React.ReactNode; removeLabel: string; onRemove: () => void; open?: boolean; children: React.ReactNode }) {
  return (
    <div className="ds-disclosure">
      <details {...(open !== undefined ? { open } : {})}><summary>{summary}</summary>{children}</details>
      <button className="btn btn--icon ds-disclosure__remove" aria-label={removeLabel} onClick={onRemove}>×</button>
    </div>
  )
}

export function AddByName({ placeholder, onAdd, state, make }: { placeholder: string; onAdd: (a: DesignAction) => void; state: DesignState; make: (name: string) => DesignAction }) {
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

/** A multi-picker of feature ids: checkboxes, so an id cannot be misspelt. `onToggle` sends the change. */
export function FeaturePicker({ label, chosen, options, onToggle }: { label: string; chosen: string[]; options: string[]; onToggle: (id: string) => void }) {
  const all = [...new Set([...options, ...chosen])]
  if (all.length === 0) return null
  return (
    <div className="ds-row" role="group" aria-label={label}>
      <span className="ds-key">{label.split('.').pop()}</span>
      {all.map((o) => <label key={o}><input type="checkbox" aria-label={`${label}: ${o}`} checked={chosen.includes(o)} onChange={() => onToggle(o)} /> {o}</label>)}
    </div>
  )
}

export const strings = (v: Json | undefined): string[] => (Array.isArray(v) ? v.map(String) : [])

/** A "none" choice plus the options: for a field that may be left out. */
export function OptionalChoice({ value, options, label, none, onPick }: { value: Json | undefined; options: string[]; label: string; none: string; onPick: (v: string | undefined) => void }) {
  const current = value === undefined ? '' : String(value)
  return (
    <select aria-label={label} value={current} onChange={(e) => onPick(e.target.value === '' ? undefined : e.target.value)}>
      <option value="">{none}</option>
      {current !== '' && !options.includes(current) && <option>{current}</option>}
      {options.map((o) => <option key={o}>{o}</option>)}
    </select>
  )
}

