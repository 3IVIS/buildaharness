import { useCallback, useEffect, useState } from 'react'
import type { Workplan, WorkplanSnapshot } from '@buildaharness/aielia'
import { useDialogs } from '../shared-ui/dialogs'
import { Icon, ICON_PATHS, IconButton } from '../shared-ui/icons'
import { changeSentence } from './history-words'
import type { PlanServices } from './plan-services'

const when = (at: string): string => new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
export const nameOfVersion = (s: WorkplanSnapshot): string => s.label ?? (s.kind === 'before_restore' ? 'Before a restore' : 'Saved version')

interface Props {
  plan: Workplan
  plans: PlanServices['plans']
  onPlan: (next: Workplan) => void
  run: (task: () => Promise<void>) => unknown
  /** When the version being compared with was saved. */
  comparing?: string
  onCompare: (version: WorkplanSnapshot | undefined) => void
}

/** The open plan's saved versions, each of which can be restored, and the changes made to it. */
export function HistoryPanel({ plan, plans, onPlan, run, comparing, onCompare }: Props): React.JSX.Element {
  const dialogs = useDialogs()
  const [versions, setVersions] = useState<WorkplanSnapshot[]>([])
  const [changes, setChanges] = useState<{ label: string; at: string; undone: boolean }[]>([])

  const read = useCallback(async (): Promise<void> => {
    setVersions(await plans.snapshots(plan.id))
    setChanges(await plans.history(plan.id))
  }, [plans, plan.id])
  useEffect(() => { run(read) }, [read, run, plan.revision])

  const save = (): void => void run(async () => {
    const label = await dialogs.ask('Name this version (optional)?')
    // Closing the question saves nothing.
    if (label === undefined) return
    await plans.saveSnapshot(plan.id, label)
    await read()
  })
  const restore = (index: number): void => void run(async () => {
    const done = await plans.restoreSnapshot(plan.id, index)
    if (!done.ok) throw new Error(done.reasons.map((r) => r.reason).join('; '))
    onPlan(done.plan)
    await read()
  })

  return (
    <>
      <button type="button" className="plan-primary" onClick={save}>Save version</button>
      <ul className="write__rows" aria-label="Versions">
        {versions.map((v, index) => (
          <li key={index} className="plan-row">
            <span className="plan-row__name">{nameOfVersion(v)}<br /><span className="write__muted"><time dateTime={v.at}>{when(v.at)}</time> · {v.plan.tasks.length} tasks</span></span>
            <button type="button" className="write__iconbtn" aria-label={`Compare with ${nameOfVersion(v)}`} title={comparing === v.at ? 'Stop comparing' : 'Compare with the plan now'} aria-pressed={comparing === v.at} onClick={() => onCompare(comparing === v.at ? undefined : v)}><Icon d={ICON_PATHS.compare} /></button>
            <IconButton label={`Restore ${nameOfVersion(v)}`} icon="restore" onClick={() => restore(index)} />
          </li>
        )).reverse()}
      </ul>
      {versions.length === 0 && <p className="write__muted">No saved versions yet. Restoring one saves the present plan first.</p>}
      <h3>Changes</h3>
      {changes.length === 0 ? <p className="write__muted">Nothing has changed yet.</p> : (
        <ol className="write__rows" aria-label="Changes">
          {changes.map((c, i) => (
            <li key={i}><span>{changeSentence(c.label)} on <time dateTime={c.at}>{when(c.at)}</time>{c.undone && ', then undone'}.</span></li>
          ))}
        </ol>
      )}
    </>
  )
}
