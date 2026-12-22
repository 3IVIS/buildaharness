/**
 * The parts palette, on the left of the canvas: the app's own parts (read a folder, ask a model, wait for approval and so on), each with
 * the operations it can be used for as a step. Drag one onto a lane to add a step at the end of that action, or press it to add it to the
 * action chosen in the menu. The parts are no longer listed in Settings: this is the one place to add them.
 */
import { useState } from 'react'
import type { PartSummary } from '../../design/design-state'

export const PART_MIME = 'application/buildaharness-part'

export function PartsPalette({ parts, onAdd }: { parts: PartSummary[]; onAdd: (partId: string, operation: string) => void }) {
  const [query, setQuery] = useState('')
  const usable = parts.filter((p) => p.stepOperations.length > 0)
  const shown = usable.filter((p) => (p.id + ' ' + p.description).toLowerCase().includes(query.toLowerCase()))
  return (
    <aside className="parts-palette" aria-label="Parts">
      <h2 className="parts-palette__title">Parts</h2>
      <p className="parts-palette__hint">Drag a part onto an action to add a step to it, or press it to add it to the chosen action.</p>
      <p className="parts-palette__hint"><a href="https://buildaharness.com/parts" target="_blank" rel="noopener noreferrer">What each part does</a> (opens the Parts page)</p>
      <input className="ds-input" placeholder="Find a part" aria-label="Find a part" value={query} onChange={(e) => setQuery(e.target.value)} />
      <ul className="parts-palette__list">
        {shown.map((p) => (
          <li key={p.id} className="parts-palette__part">
            <span className="parts-palette__name" title={p.description}>{p.id.replace('parts.', '')}</span>
            {p.stepOperations.map((op) => (
              <button
                key={op}
                type="button"
                className="parts-palette__chip"
                draggable
                title={p.description}
                aria-label={`Add ${p.id.replace('parts.', '')} ${op}`}
                onDragStart={(e) => { e.dataTransfer.setData(PART_MIME, JSON.stringify({ partId: p.id, operation: op })); e.dataTransfer.effectAllowed = 'copy' }}
                onClick={() => onAdd(p.id, op)}
              >{op}</button>
            ))}
          </li>
        ))}
        {shown.length === 0 && <li className="ds-muted">No part matches.</li>}
      </ul>
    </aside>
  )
}
