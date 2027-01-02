import { t } from '../messages/routines'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ROUTINE_STEP_LABELS, routineStepCards, stepsUsing, type Routine, type RoutineOperation, type RoutineStepType } from '@buildaharness/aielia'
import { IconButton } from '../shared-ui/icons'
import { useDraft, KEEP_DRAFT } from '../shared-ui/drafts'
import { fieldToFill, StepEditor } from './StepEditor'

const stepDraftKey = (routineId: string, stepId: string): string => `routines:${routineId}:step:${stepId}`

/** A step with typed changes that were neither saved nor cancelled says so. */
function Unsaved({ draftKey }: { draftKey: string }): React.JSX.Element | null {
  return useDraft<unknown>(draftKey, null).held ? <span>{t('unsavedChanges')}</span> : null
}

/** The routine's steps as a flow. Click a step to edit it; drag it, or press Alt with an arrow key on it, to move it. Without `onChange` it is only read. */
export function StepList({ routine, onChange, onCancel, wanted, onOpened }: { routine: Routine; onChange?: (ops: RoutineOperation[]) => unknown; /** A step's editor was left without saving. */ onCancel?: () => void; /** A step to open for editing, with the keyboard in it. */ wanted?: string; onOpened?: () => void }): React.JSX.Element {
  const [removed, setRemoved] = useState<{ id: string; title: string; users: string[] } | undefined>()
  const [editing, setEditing] = useState<string | undefined>()
  const [adding, setAdding] = useState(false)
  const [dragged, setDragged] = useState<string | undefined>()
  const [added, setAdded] = useState<string | undefined>()
  // the step opened because something in it is missing, whose empty field takes the keyboard
  const [filling, setFilling] = useState<string | undefined>()
  // whatever goes away (an editor, a removed step, the kinds of step) hands the keyboard to what stays
  const listBox = useRef<HTMLOListElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const focusStep = (id: string | undefined): void => {
    const head = id === undefined ? null : listBox.current?.querySelector<HTMLElement>(`[data-step="${id}"]`)
    ;(head ?? addButton.current)?.focus()
  }
  const closeStep = (id: string): void => { setEditing(undefined); focusStep(id) }
  const closeAdd = (): void => { setAdding(false); focusStep(undefined) }
  const addList = useRef<HTMLUListElement | null>(null)
  // the kinds of step close on Escape and on a press elsewhere, wherever the keyboard is
  useEffect(() => {
    if (!adding) return
    const press = (e: Event): void => {
      const at = e.target as Node
      if (!addList.current?.contains(at) && !addButton.current?.contains(at)) setAdding(false)
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      closeAdd()
    }
    document.addEventListener('pointerdown', press)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', press)
      document.removeEventListener('keydown', key)
    }
  })
  const cards = routineStepCards(routine)
  useEffect(() => {
    if (!wanted) return
    // an editor already open only needs the keyboard
    const open = listBox.current?.querySelector(`[data-step="${wanted}"]`)?.closest('li')?.querySelector('form')
    if (open) fieldToFill(open, true)?.focus()
    else { setEditing(wanted); setAdded(wanted); setFilling(wanted) }
    onOpened?.()
  }, [wanted]) // eslint-disable-line react-hooks/exhaustive-deps -- only a new request opens one
  // the choices open below the last step, often under the fold: bring them into view
  const reveal = useCallback((list: HTMLUListElement | null) => {
    addList.current = list
    list?.scrollIntoView?.({ block: 'nearest' })
  }, [])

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
          {t('removed', { title: gone.title })}{' '}{left.length === 1 ? t('stepUsedIt', { number: left[0]!.number }) : t('stepsUsedIt', { numbers: left.map((c) => c.number).join(' and ') })}{' '}
          {left.map((c) => <button key={c.id} type="button" className="write__link" onClick={() => setEditing(c.id)}>{t('reconnectStep', { number: c.number })}</button>)}
        </p>
      )}
      <ol ref={listBox} aria-label={t('steps')} className="routine-steps">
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
                    onClick={() => { setAdded(undefined); setFilling(undefined); setEditing(editing === card.id ? undefined : card.id) }}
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
                {onChange && <IconButton label={t('removeStep', { number: card.number })} icon="close" onClick={() => remove(card.id, card.title)} />}
              </div>
              <div className="write__muted routine-step__notes">
                {card.condition && <span>{card.condition}</span>}
                {card.asksFirst && <span>{t('asksFirst')}</span>}
                {card.leaves && <span>{card.leaves}</span>}
                {onChange && editing !== card.id && <Unsaved draftKey={stepDraftKey(routine.id, card.id)} />}
              </div>
              {onChange && editing === card.id && (
                <StepEditor
                  step={step}
                  card={card}
                  last={cards.length}
                  takeFocus={added === card.id && (filling === card.id ? 'missing' : true)}
                  draftKey={stepDraftKey(routine.id, card.id)}
                  onSave={(set) => {
                    closeStep(card.id)
                    if (!Object.keys(set).length) return undefined
                    // a refused change opens the step again, with what was typed
                    return Promise.resolve(onChange([{ op: 'update_step', id: card.id, set }])).then((result) => {
                      if (result === KEEP_DRAFT) setEditing((now) => now ?? card.id)
                      return result
                    })
                  }}
                  onMove={(to) => move(card.id, to)}
                  onClose={() => closeStep(card.id)}
                  onCancel={onCancel}
                />
              )}
            </li>
          )
        })}
      </ol>
      {cards.length === 0 && <p className="write__muted">{t('noStepsYet')}</p>}
      {onChange && <button ref={addButton} type="button" className={cards.length === 0 ? 'plan-primary' : undefined} aria-expanded={adding} onClick={() => setAdding(!adding)}>{cards.length === 0 ? t('addFirstStep') : t('addStep')}</button>}
      {adding && (
        <ul className="routine-add" aria-label={t('kindsOfStep')} ref={reveal}>
          {(Object.keys(ROUTINE_STEP_LABELS) as RoutineStepType[]).map((type) => (
            <li key={type}><button type="button" onClick={() => add(type)}>{ROUTINE_STEP_LABELS[type]}</button></li>
          ))}
        </ul>
      )}
    </>
  )
}
