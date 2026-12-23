import { useCallback, useEffect, useRef, useState } from 'react'
import { workplanView, type PlanStoreService, type Workplan, type WorkplanOperation, type WorkplanStatus, type WorkplanTask } from '@buildaharness/aielia'
import { dropPlace, dropZone, indentTreeItem, nextNumberedId, outdentTreeItem, outlineAfter, outlineCommand, outlineRows, outlineStep, type DropZone, type OutlineCommand, type SpendStore, type TreePlace, type TreeResult } from '@buildaharness/runtime'

export const STATUS_WORDS: Record<WorkplanStatus, string> = { todo: 'To do', doing: 'Doing', blocked: 'Blocked', done: 'Done', dropped: 'Dropped' }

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
}

export const localDay = (): string => {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}
export const shortDay = (day: string): string => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' })
const newId = (tasks: readonly WorkplanTask[]): string => nextNumberedId(new Set(tasks.map((t) => t.id)), (n) => `t${n}`)

type Change = (plan: Workplan) => WorkplanOperation[] | undefined

/** The plan as an outline: titles edited in place, the structure changed by keys, a row menu or dragging. No model is called. */
export function Outline({ plan, plans, settings, onPlan, today = localDay(), selected, marked, onSelect, reveal }: OutlineProps): React.JSX.Element {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())
  const [error, setError] = useState<string | undefined>()
  const [said, setSaid] = useState('')
  const [drop, setDrop] = useState<{ id: string; zone: DropZone } | undefined>()
  const latest = useRef(plan)
  latest.current = plan
  const closedNow = useRef(closed)
  closedNow.current = closed
  const queue = useRef<Promise<void>>(Promise.resolve())
  const list = useRef<HTMLUListElement>(null)
  const wanted = useRef<string | undefined>()
  const dragged = useRef<string | undefined>()

  const closedKey = `collapsed:${plan.id}`
  useEffect(() => {
    void settings.getSetting(closedKey).then((ids) => {
      if (Array.isArray(ids)) setClosed(new Set(ids as string[]))
    })
  }, [settings, closedKey])

  const keepClosed = useCallback((next: ReadonlySet<string>): void => {
    closedNow.current = next
    setClosed(next)
    void settings.setSetting(closedKey, [...next])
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
    const box = Array.from(list.current?.querySelectorAll<HTMLInputElement>('[data-title]') ?? []).find((el) => el.dataset.title === id)
    if (box) {
      wanted.current = undefined
      box.focus()
    }
  }, [plan, closed])

  /** Changes run one after another, each worked out from the plan the one before it left. */
  function run(task: () => Promise<void>): void {
    queue.current = queue.current.then(async () => {
      setError(undefined)
      await task()
    }).catch((e) => setError(e instanceof Error ? e.message : String(e)))
  }
  function keep(next: Workplan): void {
    latest.current = next
    onPlan(next)
  }
  function change(label: string, make: Change, after?: () => void): void {
    run(async () => {
      const ops = make(latest.current)
      if (!ops) return
      const done = await plans.apply(latest.current.id, ops, { by: 'person', label })
      if (!done.ok) throw new Error(done.reasons.map((r) => r.reason).join('; '))
      after?.()
      keep(done.plan)
    })
  }
  function step(way: 'undo' | 'redo'): void {
    run(async () => {
      const done = await plans[way](latest.current.id)
      if (!done.ok) return setSaid(done.reason)
      setSaid(`${way === 'undo' ? 'Undid' : 'Redid'}: ${done.label}`)
      keep(done.plan)
    })
  }

  function add(place: (p: Workplan) => TreePlace): void {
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
      title = task.title.trim() || 'Untitled task'
      const rows = outlineRows(p.tasks, closedNow.current)
      const at = rows.findIndex((r) => r.item.id === id)
      // The row above, or else the next one that stays.
      wanted.current = rows[at - 1]?.item.id ?? rows.slice(at + 1).find((r) => r.depth <= rows[at]!.depth)?.item.id
      return [{ op: 'remove_task', id }]
    }, () => setSaid(`Deleted "${title}". Undo brings it back.`))
  }

  function focusBeside(id: string, by: -1 | 1): void {
    const rows = outlineRows(latest.current.tasks, closedNow.current)
    const next = rows[rows.findIndex((r) => r.item.id === id) + by]
    if (next) Array.from(list.current?.querySelectorAll<HTMLInputElement>('[data-title]') ?? []).find((el) => el.dataset.title === next.item.id)?.focus()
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

  const view = workplanView(plan, today)
  const rows = outlineRows(plan.tasks, closed)

  function zoneAt(e: React.DragEvent<HTMLLIElement>): DropZone {
    const box = e.currentTarget.getBoundingClientRect()
    return dropZone(e.clientY - box.top, box.height)
  }
  function placeAt(id: string, zone: DropZone): TreePlace | undefined {
    return dragged.current === undefined ? undefined : dropPlace(latest.current.tasks, dragged.current, id, zone, closedNow.current)
  }

  return (
    <div className="outline" onKeyDown={(e) => {
      // Undo and redo also work away from a title; a field with its own typing keeps them.
      if (e.defaultPrevented || e.target instanceof HTMLInputElement) return
      const cmd = outlineCommand(e)
      if (cmd === 'undo' || cmd === 'redo') {
        e.preventDefault()
        step(cmd)
      }
    }}>
      <div className="outline__bar" role="toolbar" aria-label="Outline">
        <button type="button" className="plan-primary" onClick={addLast}>Add task</button>
        <button type="button" className="write__link" onClick={() => step('undo')}>Undo</button>
        <button type="button" className="write__link" onClick={() => step('redo')}>Redo</button>
      </div>
      {error && <p role="alert">{error}</p>}
      <p className="outline__said write__muted" role="status">{said}</p>
      {rows.length === 0 ? <p className="write__muted">No tasks yet.</p> : (
        <>
          <p className="write__muted outline__help" id="outline-help">Enter adds a task. Tab and Shift-Tab change the level (Escape first to Tab away). Alt with the up or down arrow moves a task. Ctrl or ⌘ with a period opens or closes it, with Z undoes.</p>
          <ul className="outline__rows" ref={list} aria-label="Tasks" aria-describedby="outline-help">
            {rows.map(({ item: task, depth, hasChildren, closed: shut }) => {
              const number = view.numbers[task.id]
              const name = `${number} ${task.title.trim() || 'Untitled task'}`
              const computed = view.schedule.ok ? view.schedule.tasks[task.id] : undefined
              const status = view.status[task.id]!
              const before = plan.links.filter((l) => l.to.id === task.id)
              return (
                <li
                  key={task.id}
                  className={`outline__row outline__row--${status}${selected === task.id ? ' outline__row--selected' : ''}${marked?.has(task.id) ? ' outline__row--changed' : ''}${drop?.id === task.id ? ` outline__row--drop-${drop.zone}` : ''}`}
                  style={{ marginLeft: `${depth * 24}px` }}
                  aria-level={depth + 1}
                  aria-current={selected === task.id ? 'true' : undefined}
                  onFocus={() => onSelect?.(task.id)}
                  onClick={() => onSelect?.(task.id)}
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
                    title="Drag to move"
                    onDragStart={(e) => {
                      dragged.current = task.id
                      e.dataTransfer?.setData('text/plain', task.id)
                    }}
                    onDragEnd={() => {
                      dragged.current = undefined
                      setDrop(undefined)
                    }}
                  >⠿</span>
                  {hasChildren
                    ? <button type="button" className="outline__twist" aria-expanded={!shut} aria-label={`${shut ? 'Open' : 'Close'} ${name}`} onClick={() => toggle(task.id)}>{shut ? '▸' : '▾'}</button>
                    : <span className="outline__twist" />}
                  <span className="outline__number">{number}</span>
                  <Field
                    className="outline__title"
                    data-title={task.id}
                    label={`Title of task ${number}`}
                    value={task.title}
                    placeholder="Untitled task"
                    onSave={(title) => change('rename task', (p) => (p.tasks.some((t) => t.id === task.id) ? [{ op: 'update_task', id: task.id, title }] : undefined))}
                    onCommand={(press, field) => {
                      const cmd = outlineCommand(press, field)
                      return cmd ? { run: () => command(cmd, task.id), saveFirst: cmd !== 'undo' && cmd !== 'redo' } : undefined
                    }}
                    onRelease={() => setSaid('Tab now leaves the field.')}
                  />
                  {before.map((l) => <span key={l.id} className="outline__chip" title={`Depends on ${plan.tasks.find((t) => t.id === l.from.id)?.title ?? ''}`}>← {view.numbers[l.from.id]}</span>)}
                  {hasChildren ? (
                    <>
                      <span className="outline__meta">{computed ? `${computed.duration}d` : ''}</span>
                      <span className="outline__meta">{STATUS_WORDS[status]}</span>
                    </>
                  ) : (
                    <>
                      <span className="outline__meta">
                        {task.durationGuess && <span title="A guess by the model">~</span>}
                        <Field
                          className="outline__days"
                          label={`Working days for ${name}`}
                          value={task.duration === undefined ? '' : String(task.duration)}
                          placeholder="?"
                          inputMode="numeric"
                          onSave={(text) => {
                            const duration = text.trim() === '' ? null : Number(text)
                            change('set duration', () => [{ op: 'update_task', id: task.id, duration }])
                          }}
                        />d
                      </span>
                      <select aria-label={`Status of ${name}`} className="outline__status" value={task.status} onChange={(e) => {
                        const next = e.target.value as WorkplanStatus
                        change('set status', () => [{ op: 'update_task', id: task.id, status: next }])
                      }}>
                        {Object.entries(STATUS_WORDS).map(([value, word]) => <option key={value} value={value}>{word}</option>)}
                      </select>
                    </>
                  )}
                  <span className="outline__meta outline__dates">{!computed ? '' : computed.start && computed.finish ? `${shortDay(computed.start)} – ${shortDay(computed.finish)}` : `day ${computed.startDay}–${computed.finishDay}`}</span>
                  {computed?.lateBy !== undefined && <span className="outline__mark outline__mark--late">{computed.lateBy}d late</span>}
                  {computed?.critical && !computed.finished && <span className="outline__mark" title="Any slip moves the end of the plan">critical</span>}
                  <details className="outline__menu">
                    <summary aria-label={`Actions for ${name}`}>⋯</summary>
                    <div onClick={(e) => e.currentTarget.parentElement?.removeAttribute('open')}>
                      <button type="button" onClick={() => addAfter(task.id)}>Add below</button>
                      <button type="button" onClick={() => addInside(task.id)}>Add subtask</button>
                      <button type="button" onClick={() => moveStep(task.id, -1)}>Move up</button>
                      <button type="button" onClick={() => moveStep(task.id, 1)}>Move down</button>
                      <button type="button" onClick={() => indent(task.id)}>Indent</button>
                      <button type="button" onClick={() => outdent(task.id)}>Outdent</button>
                      <button type="button" onClick={() => remove(task.id)}>{hasChildren ? 'Delete with subtasks' : 'Delete'}</button>
                    </div>
                  </details>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </div>
  )
}

type Press = React.KeyboardEvent<HTMLInputElement>

interface FieldProps {
  value: string
  label: string
  placeholder: string
  className: string
  inputMode?: 'numeric'
  'data-title'?: string
  onSave: (text: string) => void
  onCommand?: (press: Press, field: { text: string; edited: boolean }) => { run: () => boolean; saveFirst: boolean } | undefined
  onRelease?: () => void
}

/** A borderless field edited in place, saved on leaving it, on Enter and before a command. Escape puts the saved value back. */
function Field({ value, label, onSave, onCommand, onRelease, inputMode, ...rest }: FieldProps): React.JSX.Element {
  const [text, setText] = useState(value)
  const sent = useRef(value)
  /** After Escape the next Tab moves the focus as usual, so the outline is not a trap for the keyboard. */
  const released = useRef(false)
  useEffect(() => {
    setText(value)
    sent.current = value
  }, [value])

  function save(): void {
    if (text === sent.current) return
    if (inputMode === 'numeric' && !/^\s*\d{0,5}\s*$/.test(text)) return setText(sent.current)
    sent.current = text
    onSave(text)
  }

  return (
    <input
      {...rest}
      aria-label={label}
      inputMode={inputMode}
      value={text}
      onChange={(e) => {
        released.current = false
        setText(e.target.value)
      }}
      onBlur={() => {
        released.current = false
        save()
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape') {
          e.preventDefault()
          setText(sent.current)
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
}
