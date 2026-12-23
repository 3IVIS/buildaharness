import { useCallback, useState } from 'react'
import { ROUTINE_STEP_LABELS, routineStepCards, stepsUsing, type Routine, type RoutineOperation, type RoutineStepType } from '@buildaharness/aielia'
import { useDialogs } from '../shared-ui/dialogs'
import { IconButton } from '../shared-ui/icons'
import { StepEditor } from './StepEditor'

/** The routine's steps as cards. Click a card to edit it; drag it, or press Alt with an arrow key on it, to move it. */
export function StepList({ routine, onChange }: { routine: Routine; onChange: (ops: RoutineOperation[]) => void }): React.JSX.Element {
  const dialogs = useDialogs()
  const [editing, setEditing] = useState<string | undefined>()
  const [adding, setAdding] = useState(false)
  const [dragged, setDragged] = useState<string | undefined>()
  const cards = routineStepCards(routine)
  // the choices open below the last step, often under the fold: bring them into view
  const reveal = useCallback((list: HTMLUListElement | null) => list?.scrollIntoView?.({ block: 'nearest' }), [])

  const move = (id: string, index: number): void => {
    if (index >= 0 && index < cards.length) onChange([{ op: 'move_step', id, index }])
  }
  const add = (type: RoutineStepType): void => {
    const id = crypto.randomUUID()
    setAdding(false)
    setEditing(id)
    onChange([{ op: 'add_step', id, step: { type } }])
  }
  async function remove(id: string, title: string): Promise<void> {
    // undo brings a step back, so only a step that others depend on is asked about
    const users = stepsUsing(routine, id)
    const which = users.length === 1 ? `Step ${users[0]} uses` : `Steps ${users.join(' and ')} use`
    if (users.length && !(await dialogs.confirm(`${which} "${title}" and will need another step chosen. You can undo this.`, { yes: 'Remove' }))) return
    onChange([{ op: 'remove_step', id }])
  }

  return (
    <>
      <ol aria-label="Steps" className="routine-steps">
        {cards.map((card, index) => {
          const step = routine.steps.find((s) => s.id === card.id)!
          return (
            <li
              key={card.id}
              className="routine-card"
              draggable={editing !== card.id}
              onDragStart={(e) => { setDragged(card.id); e.dataTransfer?.setData('text/plain', card.id) }}
              onDragEnd={() => setDragged(undefined)}
              onDragOver={(e) => { if (dragged) e.preventDefault() }}
              onDrop={(e) => { e.preventDefault(); if (dragged && dragged !== card.id) move(dragged, index); setDragged(undefined) }}
            >
              <div className="routine-card__head">
                <button
                  type="button"
                  className="write__link routine-card__main"
                  aria-expanded={editing === card.id}
                  aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                  onClick={() => setEditing(editing === card.id ? undefined : card.id)}
                  onKeyDown={(e) => {
                    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
                    e.preventDefault()
                    move(card.id, e.key === 'ArrowUp' ? index - 1 : index + 1)
                  }}
                >
                  <strong>{card.number}. {card.title}</strong>
                  {card.detail && <span>{card.detail}</span>}
                </button>
                <IconButton label={`Remove step ${card.number}`} icon="close" onClick={() => void remove(card.id, card.title)} />
              </div>
              <div className="write__muted routine-card__notes">
                {card.condition && <span>{card.condition}</span>}
                {card.asksFirst && <span>Asks first</span>}
                {card.leaves && <span>{card.leaves}</span>}
              </div>
              {editing === card.id && (
                <StepEditor
                  step={step}
                  card={card}
                  last={cards.length}
                  onSave={(set) => { setEditing(undefined); if (Object.keys(set).length) onChange([{ op: 'update_step', id: card.id, set }]) }}
                  onMove={(to) => move(card.id, to)}
                  onClose={() => setEditing(undefined)}
                />
              )}
            </li>
          )
        })}
      </ol>
      {cards.length === 0 && <p className="write__muted">No steps yet.</p>}
      <button type="button" aria-expanded={adding} onClick={() => setAdding(!adding)}>+ Add step</button>
      {adding && (
        <ul className="routine-add" aria-label="Kinds of step" ref={reveal}>
          {(Object.keys(ROUTINE_STEP_LABELS) as RoutineStepType[]).map((type) => (
            <li key={type}><button type="button" onClick={() => add(type)}>{ROUTINE_STEP_LABELS[type]}</button></li>
          ))}
        </ul>
      )}
    </>
  )
}
