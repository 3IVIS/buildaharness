import { dateLocale } from '../shared-ui/language'
import { t } from '../messages/plan'
import { useCallback, useEffect, useRef, useState } from 'react'
import { noteUnsaved, SAVES_ON_LEAVE } from './leave-save'
import { useLeaveField } from '../shared-ui/drafts'
import { StaleDraft } from '../shared-ui/StaleDraft'
import { applyWorkplanOperations, planChain, planRefusalText, workplanView, type PlanComparison, type PlanStoreService, type Workplan, type WorkplanOperation, type WorkplanStatus, type WorkplanTask } from '@buildaharness/aielia'
import { dropPlace, dropZone, indentTreeItem, nextNumberedId, outdentTreeItem, outlineAfter, outlineCommand, outlineRows, outlineStep, type DropZone, type OutlineCommand, type SpendStore, type TreePlace, type TreeResult } from '@buildaharness/runtime'
import { Hint } from '../shared-ui/Hint'
import { UndoRedo } from '../shared-ui/UndoRedo'
import { LinkFields, type Edit } from './Details'
import { RowMenu } from '../shared-ui/RowMenu'
import { inBar } from './bar-slot'
import { StatusIcon } from './StatusIcon'
import { stepPlan, useUndoKeys } from './useUndoKeys'
import { localDay } from '../shared-ui/dates'

export const STATUS_WORDS: Record<WorkplanStatus, string> = {
  get todo() { return t('toDo') },
  get doing() { return t('doing') },
  get blocked() { return t('blocked') },
  get done() { return t('done') },
  get dropped() { return t('dropped') },
}

function StatusMark({ status, title }: { status: WorkplanStatus; title: string }): React.JSX.Element {
  return <span className="outline__dot" title={title}><StatusIcon status={status} /><span className="visually-hidden">{title}</span></span>
}

export interface OutlineProps {
  plan: Workplan
  plans: PlanStoreService
  /** Where the closed branches are remembered. */
  settings: SpendStore
  onPlan: (plan: Workplan) => void
  /** A calendar day; the device's own when left out. */
  today?: string
  selected?: string
  /** Tasks a waiting proposal would change or remove. */
  marked?: ReadonlySet<string>
  /** The row the person is on. */
  onSelect?: (id: string) => void
  /** A task to open the way to and put the focus on; a new object asks again. */
  reveal?: { id: string }
  /** Only these rows show (the filter's matches and what is above them), with every branch open. */
  only?: ReadonlySet<string>
  /** Clears the filter, so that a task just added is not hidden by it. */
  onShowAll?: () => void
  /** A saved version being compared with. */
  compare?: PlanComparison
  /** Where the Plan screen's toolbar takes this view's controls. */
  barSlot?: HTMLElement | null
}

// Made once: a long plan writes hundreds of dates on each draw, and `toLocaleDateString` with options builds a formatter every time.
const formats = new Map<string, Intl.DateTimeFormat>()
const dayFormat = (year: boolean): Intl.DateTimeFormat => {
  const key = `${dateLocale()} ${year}`
  let made = formats.get(key)
  if (!made) formats.set(key, (made = new Intl.DateTimeFormat(dateLocale(), { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' as const } : {}), timeZone: 'UTC' })))
  return made
}
const at = (day: string): Date => new Date(`${day}T00:00:00Z`)
/** A day in words; the year only when it is not the current one. */
export const shortDay = (day: string): string => (day.slice(0, 4) === localDay().slice(0, 4) ? dayFormat(false) : dayFormat(true)).format(at(day))
/** A run of days in words, with the year said once when both ends share it. */
export const dayRange = (from: string, to: string): string =>
  `${from.slice(0, 4) === to.slice(0, 4) ? dayFormat(false).format(at(from)) : shortDay(from)} – ${shortDay(to)}`
const newId = (tasks: readonly WorkplanTask[]): string => nextNumberedId(new Set(tasks.map((t) => t.id)), (n) => `t${n}`)

const help = (): string => t('outlineHelp')

const inMenu = (target: EventTarget): boolean => (target as Element).closest('.outline__menu') !== null

type Change = (plan: Workplan) => WorkplanOperation[] | undefined

/** The plan as an outline: titles edited in place, the structure changed by keys, a row menu or dragging. No model is called. */
export function Outline({ plan, plans, settings, onPlan, today = localDay(), selected, marked, onSelect, reveal, only, onShowAll, compare, barSlot }: OutlineProps): React.JSX.Element {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())
  const [error, setError] = useState<string | undefined>()
  const [said, setSaid] = useState('')
  // Whose actions menu was last opened: what it offers is worked out for that row alone.
  const [menuFor, setMenuFor] = useState<string | undefined>()
  const [drop, setDrop] = useState<{ id: string; zone: DropZone } | undefined>()
  const latest = useRef(plan)
  latest.current = plan
  const closedNow = useRef(closed)
  closedNow.current = closed
  const queue = useRef<Promise<void>>(Promise.resolve())
  const list = useRef<HTMLUListElement>(null)
  const wanted = useRef<string | undefined>()
  const dragged = useRef<string | undefined>()

  // A refusal is about the plan as it was; a later change, from anywhere, ends it.
  useEffect(() => setError(undefined), [plan.revision])

  const closedKey = `collapsed:${plan.id}`
  useEffect(() => {
    void settings.getSetting(closedKey).then((ids) => {
      if (Array.isArray(ids)) setClosed(new Set(ids as string[]))
    })
  }, [settings, closedKey])

  const keepClosed = useCallback((next: ReadonlySet<string>): void => {
    closedNow.current = next
    setClosed(next)
    // Which branches are closed is only a matter of the view: not remembering it is no loss.
    void settings.setSetting(closedKey, [...next]).catch(() => undefined)
  }, [settings, closedKey])
  const open = (id: string | undefined): void => {
    if (id === undefined || !closedNow.current.has(id)) return
    const next = new Set(closedNow.current)
    next.delete(id)
    keepClosed(next)
  }
  const toggle = (id: string): void => {
    const next = new Set(closedNow.current)
    if (!next.delete(id)) next.add(id)
    keepClosed(next)
  }

  useEffect(() => {
    if (!reveal) return
    const next = new Set(closedNow.current)
    for (let at = latest.current.tasks.find((t) => t.id === reveal.id)?.parentId; at !== undefined; at = latest.current.tasks.find((t) => t.id === at)?.parentId) next.delete(at)
    wanted.current = reveal.id
    keepClosed(next)
  }, [reveal, keepClosed])

  // After a change the row asked for gets the focus: it may be new, or its element may have been moved.
  useEffect(() => {
    const id = wanted.current
    if (id === undefined) return
    const box = Array.from(list.current?.querySelectorAll<HTMLTextAreaElement>('[data-title]') ?? []).find((el) => el.dataset.title === id)
    if (box) {
      wanted.current = undefined
      box.focus()
    }
  }, [plan, closed])

  /** Changes run one after another, each worked out from the plan the one before it left. */
  function run(task: () => Promise<void>): Promise<void> {
    return (queue.current = queue.current.then(async () => {
      setError(undefined)
      await task()
    }).catch((e) => setError(e instanceof Error ? e.message : String(e))))
  }
  function keep(next: Workplan): void {
    latest.current = next
    onPlan(next)
  }
  /** `field`: a change to a task's own fields, whose `make` only builds the change and so may be asked twice. */
  function change(label: string, make: Change, after?: () => void, field = false): Promise<void> {
    // noted now, before it waits its turn: a reload would drop it (see leave-save.ts)
    const now = field ? make(latest.current) : undefined
    const stored = now ? noteUnsaved(latest.current.id, label, now) : undefined
    return run(async () => {
      // A new or moved task is placed in the plan as stored: another tab may have added to it. A field's own change keeps to what
      // was on screen, so that a newer value shows as one (StaleDraft) instead of being placed under this one unseen.
      if (!field) {
        const stored = await plans.load(latest.current.id)
        if (stored && stored.revision > latest.current.revision) keep(stored)
      }
      const ops = make(latest.current)
      if (!ops) return
      const done = await plans.apply(latest.current.id, ops, { by: 'person', label })
      stored?.()
      if (!done.ok) throw new Error(planRefusalText(latest.current, done.reasons))
      after?.()
      keep(done.plan)
    })
  }
  function step(way: 'undo' | 'redo'): void {
    run(() => stepPlan(plans, latest.current.id, way, setSaid, keep))
  }

  function add(place: (p: Workplan) => TreePlace): void {
    if (only) {
      onShowAll?.()
      setSaid(t('theFilterWasClearedSo'))
    }
    change('add task', (p) => {
      const id = newId(p.tasks)
      const at = place(p)
      wanted.current = id
      open(at.parentId)
      return [{ op: 'add_task', id, title: '', ...at }]
    })
  }
  const addAfter = (id: string): void => add((p) => outlineAfter(p.tasks, id, closedNow.current))
  const addLast = (): void => add(() => ({}))
  const addInside = (id: string): void => add(() => ({ parentId: id }))

  function move(id: string, label: string, place: (p: Workplan) => TreePlace | undefined): void {
    change(label, (p) => {
      const at = place(p)
      if (!at) return undefined
      wanted.current = id
      open(at.parentId)
      return [{ op: 'move_task', id, ...at }]
    })
  }
  const placeFrom = (result: TreeResult<WorkplanTask>, id: string): TreePlace | undefined => {
    const moved = result.ok ? result.items.find((t) => t.id === id) : undefined
    return moved && { parentId: moved.parentId, index: moved.order }
  }
  const indent = (id: string): void => move(id, 'indent task', (p) => placeFrom(indentTreeItem(p.tasks, id), id))
  const outdent = (id: string): void => move(id, 'outdent task', (p) => placeFrom(outdentTreeItem(p.tasks, id), id))
  const moveStep = (id: string, by: -1 | 1): void => move(id, by < 0 ? 'move task up' : 'move task down', (p) => outlineStep(p.tasks, id, by))

  function remove(id: string): void {
    let title = ''
    change('delete task', (p) => {
      const task = p.tasks.find((t) => t.id === id)
      if (!task) return undefined
      title = task.title.trim() || t('untitledTask')
      const rows = outlineRows(p.tasks, closedNow.current)
      const at = rows.findIndex((r) => r.item.id === id)
      // The row above, or else the next one that stays.
      wanted.current = rows[at - 1]?.item.id ?? rows.slice(at + 1).find((r) => r.depth <= rows[at]!.depth)?.item.id
      return [{ op: 'remove_task', id }]
    }, () => setSaid(t('deletedUndoBringsItBack', { title })))
  }

  function focusBeside(id: string, by: -1 | 1): void {
    const rows = outlineRows(latest.current.tasks, closedNow.current)
    const next = rows[rows.findIndex((r) => r.item.id === id) + by]
    if (next) Array.from(list.current?.querySelectorAll<HTMLTextAreaElement>('[data-title]') ?? []).find((el) => el.dataset.title === next.item.id)?.focus()
  }

  /** Whether the command did something here; if not the key keeps its usual meaning. */
  function command(cmd: OutlineCommand, id: string): boolean {
    const { tasks } = latest.current
    const hasChildren = tasks.some((t) => t.parentId === id)
    if (cmd === 'add') addAfter(id)
    else if (cmd === 'indent') {
      if (!indentTreeItem(tasks, id).ok) return false
      indent(id)
    } else if (cmd === 'outdent') {
      if (!outdentTreeItem(tasks, id).ok) return false
      outdent(id)
    } else if (cmd === 'move_up') moveStep(id, -1)
    else if (cmd === 'move_down') moveStep(id, 1)
    else if (cmd === 'previous') focusBeside(id, -1)
    else if (cmd === 'next') focusBeside(id, 1)
    else if (cmd === 'toggle') {
      if (!hasChildren) return false
      toggle(id)
    } else if (cmd === 'remove') {
      // A task with subtasks is only deleted from its menu.
      if (hasChildren) return false
      remove(id)
    } else step(cmd)
    return true
  }

  useUndoKeys(step)

  const edit: Edit = (label, ops) => {
    change(label, () => ops)
    return Promise.resolve(true)
  }

  const view = workplanView(plan, today)
  const rows = only ? outlineRows(plan.tasks, new Set()).filter((r) => only.has(r.item.id)) : outlineRows(plan.tasks, closed)
  const chain = planChain(view)
  // Read once for all rows: each task's place among its siblings, which says what its menu can offer.
  const siblings = new Map<string | undefined, number>()
  const place = new Map<string, number>()
  for (const t of [...plan.tasks].sort((a, b) => a.order - b.order)) {
    const before = siblings.get(t.parentId) ?? 0
    place.set(t.id, before)
    siblings.set(t.parentId, before + 1)
  }

  function zoneAt(e: React.DragEvent<HTMLLIElement>): DropZone {
    const box = e.currentTarget.getBoundingClientRect()
    return dropZone(e.clientY - box.top, box.height)
  }
  function placeAt(id: string, zone: DropZone): TreePlace | undefined {
    return dragged.current === undefined ? undefined : dropPlace(latest.current.tasks, dragged.current, id, zone, closedNow.current)
  }

  return (
    <div className="outline">
      {inBar(barSlot, (
        <div className="outline__bar" role="toolbar" aria-label={t('outline')}>
          <button type="button" className="plan-primary" onClick={addLast}>{t('addTask')}</button>
          <UndoRedo onUndo={() => step('undo')} onRedo={() => step('redo')} />
          <Hint text={help()} />
        </div>
      ))}
      {error && <p role="alert">{error}</p>}
      <p className="outline__said write__muted" role="status">{said}</p>
      {rows.length === 0 ? <p className="write__muted">{only ? t('noTaskMatches') : t('noTasksYet')}</p> : (
        <>
          <p id="outline-help" hidden>{help()}</p>
          <ul className="outline__rows" ref={list} aria-label={t('tasks')} aria-describedby="outline-help">
            {rows.map(({ item: task, depth, hasChildren, closed: shut }) => {
              const was = compare?.tasks[task.id]
              const number = view.numbers[task.id]
              const name = `${number} ${task.title.trim() || t('untitledTask')}`
              const computed = view.schedule.ok ? view.schedule.tasks[task.id] : undefined
              const status = view.status[task.id]!
              const before = plan.links.filter((l) => l.to.id === task.id)
              return (
                <li
                  key={task.id}
                  className={`outline__row outline__row--${status}${chain.has(task.id) ? ' outline__row--chain' : ''}${selected === task.id ? ' outline__row--selected' : ''}${marked?.has(task.id) ? ' outline__row--changed' : ''}${drop?.id === task.id ? ` outline__row--drop-${drop.zone}` : ''}`}
                  style={{ marginLeft: `${depth * 20}px` }}
                  title={chain.has(task.id) ? t('setsTheEndDateA') : undefined}
                  aria-level={depth + 1}
                  aria-current={selected === task.id ? 'true' : undefined}
                  // Not from the row's chip and menus: choosing the task opens its panel, which would move the row from under the pointer and lose the press.
                  onFocus={(e) => { if (!inMenu(e.target)) onSelect?.(task.id) }}
                  onClick={(e) => { if (!inMenu(e.target)) onSelect?.(task.id) }}
                  onDragOver={(e) => {
                    const zone = zoneAt(e)
                    if (!placeAt(task.id, zone)) return setDrop(undefined)
                    e.preventDefault()
                    setDrop({ id: task.id, zone })
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    const id = dragged.current
                    const zone = zoneAt(e)
                    setDrop(undefined)
                    if (id === undefined || !placeAt(task.id, zone)) return
                    dragged.current = undefined
                    move(id, 'move task', (p) => dropPlace(p.tasks, id, task.id, zone, closedNow.current))
                  }}
                >
                  <span
                    className="outline__handle"
                    aria-hidden="true"
                    draggable
                    title={t('dragToMove')}
                    onDragStart={(e) => {
                      dragged.current = task.id
                      // Its own type, not text: a field the row is let go over would otherwise take the id as typing.
                      e.dataTransfer?.setData('application/x-aielia-task', task.id)
                    }}
                    onDragEnd={() => {
                      dragged.current = undefined
                      setDrop(undefined)
                    }}
                  >⠿</span>
                  {hasChildren
                    ? <button type="button" className="outline__twist" aria-expanded={!shut} aria-label={shut ? t('openNamed', { name }) : t('closeNamed', { name })} onClick={() => toggle(task.id)}>{shut ? '▸' : '▾'}</button>
                    : <span className="outline__twist" />}
                  <span className="outline__number">{number}</span>
                  <Field
                    key={`title:${task.id}`}
                    id={`plan:${plan.id}:outline:${task.id}:title`}
                    wraps
                    className="outline__title"
                    data-title={task.id}
                    label={t('titleOfTask', { number })}
                    value={task.title}
                    placeholder={t('untitledTask')}
                    onSave={(title) => change('rename task', (p) => (p.tasks.some((t) => t.id === task.id) ? [{ op: 'update_task', id: task.id, title }] : undefined), undefined, true)}
                    onCommand={(press, field) => {
                      const cmd = outlineCommand(press, field)
                      return cmd ? { run: () => command(cmd, task.id), saveFirst: cmd !== 'undo' && cmd !== 'redo' } : undefined
                    }}
                    onRelease={() => setSaid(t('tabNowLeavesTheField'))}
                  />
                  <span className="outline__after">
                    {before.length > 0 && (
                      <RowMenu keepOpen lazy className="outline__links" label={t('whatDependsOn', { name })} summary={<span className="outline__chip" title={t('dependsOn', { tasks: before.map((l) => plan.tasks.find((t) => t.id === l.from.id)?.title ?? '').join(', ') })}>{t('after', { numbers: before.map((l) => view.numbers[l.from.id]).join(', ') })}</span>}>
                        <ul>
                          {before.map((l) => (
                            <li key={l.id}>
                              <LinkFields planId={plan.id} link={l} other={`${view.numbers[l.from.id]} ${plan.tasks.find((t) => t.id === l.from.id)?.title.trim() || t('untitledTask')}`} edit={edit} onRemove={() => Array.from(list.current?.querySelectorAll<HTMLTextAreaElement>('[data-title]') ?? []).find((el) => el.dataset.title === task.id)?.focus()} />
                            </li>
                          ))}
                        </ul>
                      </RowMenu>
                    )}
                  </span>
                  <span className="outline__meta outline__duration">
                    {hasChildren ? (computed ? `${computed.duration}d` : '') : (
                      <>
                        {task.durationGuess && <span title={t('aGuessByTheModel')}>~</span>}
                        <Field
                          key={`days:${task.id}`}
                          id={`plan:${plan.id}:outline:${task.id}:days`}
                          className="outline__days"
                          label={t('workingDaysFor', { name })}
                          value={task.duration === undefined ? '' : String(task.duration)}
                          placeholder="?"
                          inputMode="numeric"
                          onRefused={(typed) => setError(t('workingDaysIsAWhole', { typed }))}
                          onSave={(text) => {
                            const duration = text.trim() === '' ? null : Number(text)
                            return change('set duration', () => [{ op: 'update_task', id: task.id, duration }], undefined, true)
                          }}
                        />d
                      </>
                    )}
                  </span>
                  <span className="outline__state">
                    {hasChildren ? <StatusMark status={status} title={t('fromItsSubtasks', { status: STATUS_WORDS[status] })} /> : (
                      <RowMenu className="outline__status" label={t('statusOf', { name, status: STATUS_WORDS[task.status] })} summary={<StatusMark status={task.status} title={STATUS_WORDS[task.status]} />}>
                        {(Object.keys(STATUS_WORDS) as WorkplanStatus[]).map((value) => (
                          <button key={value} type="button" aria-pressed={value === task.status} onClick={() => change('set status', () => [{ op: 'update_task', id: task.id, status: value }], undefined, true)}><StatusIcon status={value} /> {STATUS_WORDS[value]}</button>
                        ))}
                      </RowMenu>
                    )}
                  </span>
                  <span className="outline__meta outline__dates">{!computed ? '' : computed.start && computed.finish ? dayRange(computed.start, computed.finish) : t('day', { startDay: computed.startDay, finishDay: computed.finishDay })}</span>
                  <span className="outline__marks">
                    {computed?.overdueBy !== undefined && <span className="outline__mark outline__mark--late" title={t('itsPlannedFinishHasPassed')}><span className="outline__word">{t('overdue')}{' '}</span>{computed.overdueBy}d</span>}
                    {computed?.lateBy !== undefined && <span className="outline__mark outline__mark--late">{t('dLate', { lateBy: computed.lateBy })}</span>}
                    {was !== undefined && was.slipped !== 0 && <span className={`outline__mark${was.slipped > 0 ? ' outline__mark--late' : ''}`} title={t('againstTheComparedVersion')}>{was.slipped > 0 ? '+' : '−'}{Math.abs(was.slipped)}d</span>}
                    {chain.has(task.id) && <span className="visually-hidden">{t('setsTheEndDate')}</span>}
                  </span>
                  <RowMenu label={t('actionsFor', { name })} onOpen={() => setMenuFor(task.id)}>
                    <button type="button" onClick={() => addAfter(task.id)}>{t('addBelow')}</button>
                    <button type="button" onClick={() => addInside(task.id)}>{t('addSubtask')}</button>
                    <button type="button" disabled={place.get(task.id) === 0} onClick={() => moveStep(task.id, -1)}>{t('moveUp')}</button>
                    <button type="button" disabled={place.get(task.id) === siblings.get(task.parentId)! - 1} onClick={() => moveStep(task.id, 1)}>{t('moveDown')}</button>
                    <button type="button" disabled={menuFor === task.id ? !canIndent(plan, task.id) : place.get(task.id) === 0} onClick={() => indent(task.id)}>{t('indent')}</button>
                    <button type="button" disabled={task.parentId === undefined} onClick={() => outdent(task.id)}>{t('outdent')}</button>
                    <button type="button" onClick={() => remove(task.id)}>{hasChildren ? t('deleteWithSubtasks') : t('delete')}</button>
                  </RowMenu>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </div>
  )
}

/** Whether indenting would be accepted: a task cannot go under one it depends on, or one that depends on it. */
function canIndent(plan: Workplan, id: string): boolean {
  const result = indentTreeItem(plan.tasks, id)
  const moved = result.ok ? result.items.find((t) => t.id === id) : undefined
  return moved !== undefined && applyWorkplanOperations(plan, [{ op: 'move_task', id, parentId: moved.parentId, index: moved.order }], { by: 'person' }).ok
}

type Press = React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>

interface FieldProps {
  /** Names the plan, the task and the field: what is typed is kept under it. */
  id: string
  value: string
  label: string
  placeholder: string
  className: string
  inputMode?: 'numeric'
  /** A long text goes onto more lines instead of being cut; it still holds no line breaks. */
  wraps?: boolean
  'data-title'?: string
  /** Returns the save's promise. */
  onSave: (text: string) => unknown
  onCommand?: (press: Press, field: { text: string; edited: boolean }) => { run: () => boolean; saveFirst: boolean } | undefined
  onRelease?: () => void
  /** A number field was given something that is not a number: it goes back, and the person is told. */
  onRefused?: (typed: string) => void
}

const NUMBER = /^\s*\d{0,5}\s*$/

/** A borderless field edited in place, saved on leaving it, on Enter and before a command. Escape puts the saved value back. */
function Field({ id, value, label, onSave, onCommand, onRelease, onRefused, inputMode, wraps, ...rest }: FieldProps): React.JSX.Element {
  const field = useLeaveField(id, value, onSave, { normalize: (typed) => (inputMode === 'numeric' && !NUMBER.test(typed) ? undefined : typed) })
  const { text, commit } = field
  const save = (): void => {
    if (inputMode === 'numeric' && !NUMBER.test(text)) onRefused?.(text)
    commit()
  }
  /** After Escape the next Tab moves the focus as usual, so the outline is not a trap for the keyboard. */
  const released = useRef(false)

  const Box = wraps ? 'textarea' : 'input'
  const box = (
    <Box
      {...rest}
      {...{ [SAVES_ON_LEAVE]: true }}
      {...(wraps && { rows: 1 })}
      aria-label={label}
      inputMode={inputMode}
      value={text}
      onChange={(e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        released.current = false
        field.set(e.target.value.replace(/[\r\n]+/g, ' '))
      }}
      onBlur={() => {
        released.current = false
        save()
      }}
      onKeyDown={(e: Press) => {
        if (e.nativeEvent.isComposing) return
        // A wrapping box would take Enter as a new line.
        if (wraps && e.key === 'Enter') e.preventDefault()
        if (e.key === 'Escape') {
          e.preventDefault()
          field.revert()
          released.current = true
          onRelease?.()
          return
        }
        if (e.key === 'Tab' && released.current) return
        const asked = onCommand?.(e, { text, edited: text !== value })
        if (!asked) {
          if (e.key === 'Enter') save()
          return
        }
        if (e.key === 'Backspace' && e.repeat) return
        if (asked.saveFirst) save()
        if (asked.run()) e.preventDefault()
      }}
    />
  )
  // The hidden copy of the text behind the box gives it its height (plan.css).
  const shown = wraps ? <span className="outline__name" data-text={text || rest.placeholder}>{box}</span> : box
  return field.stale ? <>{shown}<StaleDraft saved={value} focused typed={text} onKeepMine={field.keepMine} onUseSaved={field.revert} /></> : shown
}
