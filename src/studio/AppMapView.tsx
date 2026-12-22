/**
 * The app map as a picture: one lane per action, a box per step, an arrow per connection, and marks where a control acts
 * (asks a model, waits for approval, reads a source). A thin view over app-map.ts; it changes nothing. Choosing a lane
 * selects that action in the design below, so the map and the form are one workspace.
 */
import type React from 'react'
import { BOX_H, BOX_W, type AppMap, type Chosen, type MapBox, type MapLane, type MapMark } from './app-map'

const MARK_CLASS: Record<MapMark['kind'], string> = { risk: 'map-mark map-mark--risk', model: 'map-mark map-mark--model', approval: 'map-mark map-mark--approval', source: 'map-mark map-mark--source' }

function Arrows({ lane }: { lane: MapLane }) {
  const at = new Map(lane.boxes.map((b) => [b.id, b]))
  return (
    <svg className="map-arrows" width={lane.width} height={lane.height} aria-hidden="true">
      <defs>
        <marker id={`head-${lane.action}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M0,0 L8,4 L0,8 z" fill="currentColor" />
        </marker>
      </defs>
      {lane.links.map((l, i) => {
        const a = at.get(l.from)
        const b = at.get(l.to)
        if (!a || !b) return null
        const x1 = a.x + BOX_W, y1 = a.y + BOX_H / 2, x2 = b.x, y2 = b.y + BOX_H / 2
        const mx = (x1 + x2) / 2
        return (
          <g key={i}>
            <path d={`M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2 - 2},${y2}`} fill="none" stroke="currentColor" strokeWidth="1.5" markerEnd={`url(#head-${lane.action})`} />
            {l.label && <text x={x1 + 8} y={y1 + (l.label === 'yes' ? -6 : 14)} className="map-edge-label">{l.label}</text>}
          </g>
        )
      })}
    </svg>
  )
}

/** The start and the finish carry nothing to read, so they are short and centred on the arrows. */
const END_H = 56

function Box({ box, on, onChoose }: { box: MapBox; on: boolean; onChoose?: () => void }) {
  const small = box.kind === 'start' || box.kind === 'end'
  // with nothing to choose it for (the Build screen shows the map as a picture), a box is plain text, not a button
  const press = onChoose ? { role: 'button', tabIndex: 0, 'aria-pressed': on, onClick: onChoose, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onChoose() } } } : {}
  return (
    <div className={`map-box map-box--${box.kind}${on ? ' map-box--on' : ''}${onChoose ? '' : ' map-box--static'}`} style={{ left: box.x, top: small ? box.y + (BOX_H - END_H) / 2 : box.y, width: BOX_W, height: small ? END_H : BOX_H }}
      {...press} aria-label={`${box.title}${box.marks.length ? `. ${box.marks.map((m) => m.text).join('. ')}` : ''}`}>
      <p className="map-box__title">{box.title}</p>
      {box.detail && <p className="map-box__detail">{box.detail}</p>}
      {box.marks.map((m, i) => <span key={i} className={MARK_CLASS[m.kind]}>{m.text}</span>)}
    </div>
  )
}

export function AppMapView({ map, selected = null, onSelect, chosen = null, onChoose, onAddStep, failing = {} }: { map: AppMap; /** Failing case names by action, from the last run of the cases. */ failing?: Record<string, string[]>; selected?: string | null; /** Without these the map is a picture: lanes and boxes cannot be chosen. */ onSelect?: (action: string) => void; chosen?: Chosen | null; onChoose?: (c: Chosen) => void; /** Asked for when a person wants a new step in this action; the design view takes them to the parts list. */ onAddStep?: (action: string) => void }) {
  return (
    <section className="map" aria-label="App map">
      <h2 className="map__title">App map: {map.name}</h2>
      {map.controls.length > 0 && (
        <ul className="map__controls" aria-label="Controls on the whole app">
          {map.controls.map((c, i) => <li key={i} className={MARK_CLASS[c.kind]}>{c.text}</li>)}
        </ul>
      )}
      {map.lanes.length === 0 && <p className="ds-muted">There is nothing to draw yet. Add an action below and its steps appear here.</p>}
      {map.lanes.map((lane) => (
        <div key={lane.action} className={lane.action === selected ? 'map-lane map-lane--on' : 'map-lane'}>
          {(() => {
            const inside = (
              <>
                <span className="map-lane__name">{lane.action}</span>
                {lane.description && <span className="map-lane__desc">{lane.description}</span>}
                {failing[lane.action] && <span className="map-mark map-mark--risk" role="status">{failing[lane.action]!.length === 1 ? '1 case fails' : `${failing[lane.action]!.length} cases fail`}: {failing[lane.action]!.join(', ')}</span>}
              </>
            )
            return onSelect
              ? <button type="button" className="map-lane__head" aria-pressed={lane.action === selected} onClick={() => onSelect(lane.action)}>{inside}</button>
              : <div className="map-lane__head">{inside}</div>
          })()}
          {onAddStep && <button type="button" className="btn btn--secondary map-lane__add" onClick={() => onAddStep(lane.action)}>Add a step to {lane.action}</button>}
          <div className="map-lane__scroll">
            <div className="map-lane__canvas" style={{ width: lane.width, height: lane.height }} role="group" aria-label={`The ${lane.action} action: ${lane.boxes.filter((b) => b.kind === 'step').map((b) => b.title).join(', then ') || 'no steps'}`}>
              <Arrows lane={lane} />
              {lane.boxes.map((b) => <Box key={b.id} box={b} on={chosen?.action === lane.action && chosen.boxId === b.id} onChoose={onChoose ? () => { onSelect?.(lane.action); onChoose({ action: lane.action, boxId: b.id }) } : undefined} />)}
            </div>
          </div>
        </div>
      ))}
      {map.notes.map((n, i) => <p key={i} className="ds-muted">{n}</p>)}
    </section>
  )
}
