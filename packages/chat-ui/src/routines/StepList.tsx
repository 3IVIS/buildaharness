import { useCallback, useRef, useState } from 'react'
import { ROUTINE_STEP_LABELS, routineStepCards, stepsUsing, type Routine, type RoutineOperation, type RoutineStepType } from '@buildaharness/aielia'
import { IconButton } from '../shared-ui/icons'
import { useDraft } from '../shared-ui/drafts'
import { StepEditor } from './StepEditor'

const stepDraftKey = (routineId: string, stepId: string): string => `routines:${routineId}:step:${stepId}`

/** A step with typed changes that were neither saved nor cancelled says so. */
function Unsaved({ draftKey }: { draftKey: string }): React.JSX.Element | null {
  return useDraft<unknown>(draftKey, null).held ? <span>Unsaved changes</span> : null
}

/** The routine's steps as a flow. Click a step to edit it; drag it, or press Alt with an arrow key on it, to move it. Without `onChange` it is only read. */
export function StepList({ routine, onChange }: { routine: Routine; onChange?: (ops: RoutineOperation[]) => unknown }): React.JSX.Element {
  const [removed, setRemoved] = useState<{ id: string; title: string; users: string[] } | undefined>()
  const [editing, setEditing] = useState<string | undefined>()
  const [adding, setAdding] = useState(false)
  const [dragged, setDragged] = useState<string | undefined>()
  const [added, setAdded] = useState<string | undefined>()
  // whatever goes away (an editor, a removed step, the kinds of step) hands the keyboard to what stays
  const listBox = useRef<HTMLOListElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const focusStep = (id: string | undefined): void => {
    const head = id === undefined ? null : listBox.current?.querySelector<HTMLElement>(`[data-step="${id}"]`)
    ;(head ?? addButton.current)?.focus()
  }
  const closeStep = (id: string): void => { setEditing(undefined); focusStep(id) }
  const closeAdd = (): void => { setAdding(false); focusStep(undefined) }
  const cards = routineStepCards(routine)
  // the choices open below the last step, often under the fold: bring them into view
  const reveal = useCallback((list: HTMLUListElement | null) => list?.scrollIntoView?.({ block: 'nearest' }), [])

  const move = (id: string, index: number): void => {
    if (index >= 0 && index < cards.length) onChange?.([{ op: 'move_step', id, index }])
  }
  const add = (type: RoutineStepType): void => {
    const id = crypto.randomUUID()
    closeAdd()
    setAdded(id)
    setEditing(id)
    onChange?.([{ op: 'add_step', id, step: { type } }])
  }
  /** Removing never asks: undo brings the step back. What depended on it is said afterwards, with a way to point it elsewhere. */
  function remove(id: string, title: string): void {
    const users = stepsUsing(routine, id).map((n) => cards[n - 1]!.id)
    setRemoved(users.length ? { id, title, users } : undefined)
    const at = cards.findIndex((c) => c.id === id)
    focusStep((cards[at + 1] ?? cards[at - 1])?.id)
    onChange?.([{ op: 'remove_step', id }])
  }
  const gone = removed && !routine.steps.some((s) => s.id === removed.id) ? removed : undefined
  const left = cards.filter((c) => gone?.users.includes(c.id))

  return (
    <>
      {gone && left.length > 0 && (
        <p role="status" className="routine-removed">
          Removed "{gone.title}". {left.length === 1 ? `Step ${left[0]!.number} used it.` : `Steps ${left.map((c) => c.number).join(' and ')} used it.`}{' '}
          {left.map((c) => <button key={c.id} type="button" className="write__link" onClick={() => setEditing(c.id)}>Reconnect step {c.number}</button>)}
        </p>
      )}
      <ol ref={listBox} aria-label="Steps" className="routine-steps">
        {cards.map((card, index) => {
          const step = routine.steps.find((s) => s.id === card.id)!
          const words = <><strong>{card.number}. {card.title}</strong>{card.detail && <span>{card.detail}</span>}</>
          return (
            <li
              key={card.id}
              className="routine-step"
              draggable={!!onChange && editing !== card.id}
              onDragStart={(e) => { setDragged(card.id); e.dataTransfer?.setData('text/plain', card.id) }}
              onDragEnd={() => setDragged(undefined)}
              onDragOver={(e) => { if (dragged) e.preventDefault() }}
              onDrop={(e) => { e.preventDefault(); if (dragged && dragged !== card.id) move(dragged, index); setDragged(undefined) }}
            >
              <div className="routine-step__head">
                {!onChange ? <div className="routine-step__main">{words}</div> : (
                  <button
                    type="button"
                    data-step={card.id}
                    className="routine-plain routine-step__main"
                    aria-expanded={editing === card.id}
                    aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                    onClick={() => { setAdded(undefined); setEditing(editing === card.id ? undefined : card.id) }}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape' && editing === card.id) { e.preventDefault(); setEditing(undefined); return }
                      if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
                      e.preventDefault()
                      move(card.id, e.key === 'ArrowUp' ? index - 1 : index + 1)
                    }}
                  >
                    {words}
                  </button>
                )}
                {onChange && <IconButton label={`Remove step ${card.number}`} icon="close" onClick={() => remove(card.id, card.title)} />}
              </div>
              <div className="write__muted routine-step__notes">
                {card.condition && <span>{card.condition}</span>}
                {card.asksFirst && <span>Asks first</span>}
                {card.leaves && <span>{card.leaves}</span>}
                {onChange && editing !== card.id && <Unsaved draftKey={stepDraftKey(routine.id, card.id)} />}
              </div>
              {onChange && editing === card.id && (
                <StepEditor
                  step={step}
                  card={card}
                  last={cards.length}
                  takeFocus={added === card.id}
                  draftKey={stepDraftKey(routine.id, card.id)}
                  onSave={(set) => { closeStep(card.id); return Object.keys(set).length ? onChange([{ op: 'update_step', id: card.id, set }]) : undefined }}
                  onMove={(to) => move(card.id, to)}
                  onClose={() => closeStep(card.id)}
                />
              )}
            </li>
          )
        })}
      </ol>
      {cards.length === 0 && <p className="write__muted">No steps yet.</p>}
      {onChange && <button ref={addButton} type="button" className={cards.length === 0 ? 'plan-primary' : undefined} aria-expanded={adding} onClick={() => setAdding(!adding)}>{cards.length === 0 ? 'Add first step' : '+ Add step'}</button>}
      {adding && (
        <ul className="routine-add" aria-label="Kinds of step" ref={reveal} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); closeAdd() } }}>
          {(Object.keys(ROUTINE_STEP_LABELS) as RoutineStepType[]).map((type) => (
            <li key={type}><button type="button" onClick={() => add(type)}>{ROUTINE_STEP_LABELS[type]}</button></li>
          ))}
        </ul>
      )}
    </>
  )
}
