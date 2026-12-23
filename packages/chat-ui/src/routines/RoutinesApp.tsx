import { useCallback, useEffect, useState } from 'react'
import { createRoutine, routineChangeBatch, routineOverview, allowSending, routineRecipients, unattendedRecipients, type Routine, type RoutineOperation, type RoutineOverview, type RoutineRun, PRIVACY_URL, usdText } from '@buildaharness/aielia'
import type { AppId } from '../app-switch'
import { downloadBlob } from '../download-blob'
import { AppShell } from '../shared-ui/AppShell'
import { useLayout } from '../shared-ui/useLayout'
import { useRoutineChat } from './useRoutineChat'
import { useDialogs } from '../shared-ui/dialogs'
import { SpendBadge } from '../shared-ui/SpendBadge'
import { EditableText } from '../shared-ui/EditableText'
import { IconButton } from '../shared-ui/icons'
import { ConnectionSettings } from '../write/ConnectionSettings'
import type { WriteConnection } from '../write/write-config'
import type { RoutinesServices } from './routines-services'
import { ScheduleEditor } from './ScheduleEditor'
import { StepList } from './StepList'
import { RunsPanel } from './RunsPanel'
import { WaitingPanel } from './WaitingPanel'
import '../planner/plan.css'
import './routines.css'

const LIST_ICON = 'M4 5h16M4 12h10M4 19h13'
const WAITING_ICON = 'M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18'
const SETTINGS_ICON = 'M4 7h10M18 7h2M4 17h2M10 17h10M14 4v6M6 14v6'

export interface RoutinesAppProps {
  services: RoutinesServices
  appSwitch?: (target: AppId) => void
  /** The page's own connection. A host with its own leaves it out. */
  connection?: { value: WriteConnection; onSave: (c: WriteConnection) => void; onForget?: () => void }
  /** All data was just deleted: the host forgets what it holds of its own. */
  onDeleted?: () => void
  /** A standing note above the screen (the sample says what it is). */
  notice?: React.ReactNode
  /** The screen is inside the desktop app, over the computer's own routines; otherwise it is the web page. */
  desktop?: boolean
}

interface Loaded {
  routines: Routine[]
  runs: RoutineRun[]
  view: RoutineOverview
  damaged: number
  spend: Awaited<ReturnType<RoutinesServices['spend']>>
  /** Why each routine was switched off by itself. */
  offReasons: Record<string, string>
  paused: boolean
}

const nameOf = (name: string): string => name.trim() || 'Untitled routine'

/** The Routines screen's frame: the routine list, the open routine and settings. */
export function RoutinesApp({ services, appSwitch, connection, onDeleted, notice: standing, desktop }: RoutinesAppProps): React.JSX.Element {
  const { store } = services
  const [loaded, setLoaded] = useState<Loaded | undefined>()
  const [openId, setOpenId] = useState<string | undefined>()
  const [error, setError] = useState<string | undefined>()
  const [notice, setNotice] = useState<string | undefined>()
  const [section, setSection] = useState<'steps' | 'runs'>('steps')
  const [running, setRunning] = useState(false)

  const refresh = useCallback(async (): Promise<void> => {
    const { items, damaged } = await store.list()
    const runs: RoutineRun[] = (await Promise.all(items.map((r) => store.runsOf(r.id)))).flat()
    const runner = services.runner()
    const offReasons: Record<string, string> = {}
    for (const r of items) {
      const reason = r.on ? undefined : await runner.switchedOffReason(r.id)
      if (reason) offReasons[r.id] = reason
    }
    setLoaded({ routines: items, runs, view: routineOverview(items, runs, Date.now()), damaged: damaged.length, spend: await services.spend(), offReasons, paused: await runner.paused() })
  }, [store, services])

  const run = useCallback((task: () => Promise<void>): void => {
    setError(undefined)
    setNotice(undefined)
    task().catch((e) => setError(e instanceof Error ? e.message : String(e)))
  }, [])

  useEffect(() => run(refresh), [run, refresh])

  const view = loaded?.view
  const open = view?.rows.find((r) => r.id === openId) ?? view?.rows[0]
  const routine = loaded?.routines.find((r) => r.id === open?.id)
  const notHere = {
    run: routine ? services.runner().missingHere(routine, 'person') : [],
    test: routine ? services.runner().missingHere(routine, 'test') : [],
  }

  // A phone shows the list, run records and approvals only: no chat and no editing.
  const phone = useLayout() === 'phone'
  const [goTo, setGoTo] = useState<{ tab: string } | undefined>()
  // What can be undone, newest last: the changes made here, by hand or in chat.
  const [undoable, setUndoable] = useState<{ routineId: string; actionId: string }[]>([])
  const applied = (routineId: string, actionId: string): void => setUndoable((all) => [...all, { routineId, actionId }])
  const chat = useRoutineChat({ services, routine, refresh, onOpen: (id) => { setOpenId(id); setSection('steps') }, onApplied: applied })
  const last = [...undoable].reverse().find((u) => u.routineId === routine?.id)
  const undo = (): void => {
    if (!last) return
    setUndoable((all) => all.filter((u) => u !== last))
    chat.undo(last.routineId, last.actionId)
  }
  // the chat says what it did, so a chat reply also refreshes what was spent
  const replies = chat.column.busy
  useEffect(() => { if (!replies) refresh().catch(() => {}) }, [replies, refresh])
  const explain = (runId: string): void => {
    setGoTo({ tab: 'chat' })
    void chat.explain(runId)
  }

  const create = (): void => run(async () => {
    const id = crypto.randomUUID()
    await store.update(id, () => createRoutine({ id, name: 'New routine' }))
    setOpenId(id)
    await refresh()
  })
  const remove = (id: string): void => run(async () => {
    await store.remove(id)
    await refresh()
  })
  /** Every edit is the same typed operations a chat change uses, logged so that it can be undone. */
  const change = (id: string, ops: RoutineOperation[]): void => run(async () => {
    const before = await store.get(id)
    const batch = routineChangeBatch({ store, log: services.log }, id)
    const preview = await batch.preview(ops)
    if (preview.status === 'rejected') throw new Error(`Not changed: ${preview.reasons.map((r) => r.reason).join('; ')}`)
    const result = await batch.apply(preview, { label: 'change by hand', confirmed: true })
    if (result.status === 'applied') applied(id, result.record.actionId)
    else if (result.status === 'failed') throw new Error(`Not changed: ${result.error}`)
    const after = await store.get(id)
    await refresh()
    if (before.status === 'ok' && before.value.on && after.status === 'ok' && !after.value.on) setNotice('Switched off: it no longer passes the checks.')
  })
  const switchOn = (id: string, on: boolean): void => run(async () => {
    await services.setOn(id, on)
    await refresh()
  })
  const runNow = (id: string, trigger: 'person' | 'test'): void => run(async () => {
    setRunning(true)
    try {
      await services.runNow(id, trigger)
      setSection('runs')
    } finally {
      setRunning(false)
      await refresh()
    }
  })
  /** A change made on the Waiting panel; the screen is read again even when it was refused. */
  const act = (task: () => Promise<void>): void => run(async () => {
    try {
      await task()
    } finally {
      await refresh()
    }
  })
  const pause = (paused: boolean): void => run(async () => {
    await services.runner().pauseAll(paused)
    await refresh()
  })
  const setAllowance = (id: string, allow: boolean): void => act(async () => {
    await store.update(id, (current) => current && allowSending(current, allow))
  })
  const waitingRuns = (loaded?.runs ?? [])
    .filter((r) => r.state === 'waiting_for_approval')
    .flatMap((r) => { const owner = loaded!.routines.find((x) => x.id === r.routineId); return owner ? [{ run: r, routine: owner }] : [] })
  const importFile = (file: File): void => run(async () => {
    const { added, refused } = await store.importItems(await file.text())
    if (added[0]) setOpenId(added[0].id)
    await refresh()
    setNotice(`Imported ${added.length}, switched off.${refused.length ? ` Refused: ${refused.join('; ')}` : ''}`)
  })
  const exportAll = (): void => run(async () => {
    downloadBlob(new Blob([await store.exportItems()], { type: 'application/json' }), 'aielia-routines.json')
  })
  const deleteAll = (): void => run(async () => {
    await services.deleteAllData()
    setOpenId(undefined)
    await refresh()
    onDeleted?.()
  })

  return (
    <AppShell
      app="routines"
      notice={standing}
      goTo={goTo}
      chat={phone ? undefined : { ...chat.column, toolbar: chat.toolbar }}
      appSwitch={appSwitch}
      store={window.localStorage}
      tabs={[{ id: 'routines', label: 'Routines', icon: LIST_ICON }, { id: 'waiting', label: view?.waiting ? `Waiting (${view.waiting})` : 'Waiting', icon: WAITING_ICON }, { id: 'settings', label: 'Settings', icon: SETTINGS_ICON }]}
      mainTab={{ label: 'Routine', icon: LIST_ICON }}
      status={view && <>
        <span className="write__muted">{desktop && (loaded!.paused ? 'All paused · ' : `${view.on} on · `)}{view.waiting} waiting for you · runs {usdText(view.todayUsd)} today</span>
        <SpendBadge usd={loaded!.spend.usd} byType={loaded!.spend.byType} hostName={desktop ? 'app' : 'browser'} />
      </>}
      panel={(tab) => tab === 'routines'
        ? <RoutineList scheduled={!!desktop} phone={phone} rows={view?.rows ?? []} openId={open?.id} onOpen={setOpenId} onNew={create} onDelete={remove} onImport={importFile} onExport={exportAll} />
        : tab === 'waiting'
        ? <WaitingPanel services={services} waiting={waitingRuns} act={act} />
        : <Settings desktop={!!desktop} connection={connection} onDeleteAll={deleteAll} paused={!!loaded?.paused} onPause={pause} />}
    >
      <div className="plan-main">
        <p className="write__muted" role="note">{desktop
          ? <>These are the same routines as <code>aielia routines</code> on this computer. The app starts them on their schedule while it runs; closing the window keeps it in the menu bar or tray while a routine is on.</>
          : <>This page does not run routines on a schedule, read other sites or send email. Aielia on your computer does{phone ? '.' : <>: use Export all in the routine list, then <code>aielia routines import</code>.</>}</>}</p>
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {!!loaded?.damaged && <p role="alert">{loaded.damaged} stored routine(s) cannot be read. They were left as they are.</p>}
        {!loaded ? <p className="write__muted">Opening your routines…</p> : !open || !routine ? (
          <div className="plan-empty">
            <h2>No routine yet</h2>
            <p className="write__muted">A routine is a fixed list of steps with a schedule. It is kept {desktop ? 'on this computer' : 'in this browser'}.</p>
            {!phone && <button type="button" className="plan-primary" onClick={create}>New routine</button>}
          </div>
        ) : (
          <>
            {phone ? <><h2 className="plan-title">{nameOf(open.name)}</h2><p>{routine.description}</p></> : <>
            <h2 className="plan-title">
              <EditableText label="Routine name" value={open.name} placeholder="Untitled routine" onSave={(name) => change(routine.id, [{ op: 'update_routine', name }])} />
            </h2>
            <p>
              <EditableText label="Description" value={routine.description} placeholder="Add a description" allowEmpty multiline onSave={(description) => change(routine.id, [{ op: 'update_routine', description }])} />
            </p>
            </>}
            <p>
              {/* only a host with a runner has schedules to turn on */}
              {desktop && <>
                <span>{open.on ? 'On' : 'Off'}</span>{' '}
                {(!phone || open.on) && <button type="button" className="plan-primary" disabled={!open.on && open.problems.length > 0} onClick={() => switchOn(routine.id, !open.on)}>{open.on ? 'Turn off' : 'Turn on'}</button>}{' '}
              </>}
              {!phone && <>
              <button type="button" className="write__link" disabled={running || open.problems.length > 0 || notHere.run.length > 0} onClick={() => runNow(routine.id, 'person')}>Run now</button>{' '}
              <button type="button" className="write__link" disabled={running || open.problems.length > 0 || notHere.test.length > 0} onClick={() => runNow(routine.id, 'test')}>Test (sends nothing)</button>
              </>}
              {running && <span role="status"> Running…</span>}
            </p>
            {!phone && notHere.run.length > 0 && (
              <p className="write__muted">{notHere.test.length > 0 ? `It cannot be run or tested here: ${notHere.test.join('; ')}.` : `It can be tested here, not run: ${notHere.run.join('; ')}.`}</p>
            )}
            {loaded.offReasons[routine.id] && <p role="alert">This routine was {loaded.offReasons[routine.id]}. See Runs for why.</p>}
            {open.problems.length > 0 && (
              <>
                <h3>Missing before it can {desktop ? 'be turned on' : 'run'}</h3>
                <ul>{open.problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
              </>
            )}
            {phone ? <RunsPanel routine={routine} runs={loaded.runs.filter((r) => r.routineId === routine.id)} /> : <>
            {desktop && <Allowance routine={routine} onSet={(allow) => setAllowance(routine.id, allow)} />}
            <div role="group" aria-label="Show">
              <button type="button" className="write__link" aria-pressed={section === 'steps'} onClick={() => setSection('steps')}>Steps</button>{' '}
              <button type="button" className="write__link" aria-pressed={section === 'runs'} onClick={() => setSection('runs')}>Runs</button>
              {last && <>{' '}<button type="button" className="write__link" disabled={chat.column.busy} onClick={undo}>Undo last change</button></>}
            </div>
            {section === 'runs' ? <RunsPanel routine={routine} runs={loaded.runs.filter((r) => r.routineId === routine.id)} onExplain={explain} /> : <>
            <ScheduleEditor key={`schedule-${routine.id}`} routine={routine} onChange={(ops) => change(routine.id, ops)} />
            <StepList key={routine.id} routine={routine} onChange={(ops) => change(routine.id, ops)} />
            </>}
            </>}
          </>
        )}
      </div>
    </AppShell>
  )
}

/** Whether the routine sends without asking. Allowing it is this click and its dialog, nothing else. */
function Allowance({ routine, onSet }: { routine: Routine; onSet: (allow: boolean) => void }): React.JSX.Element | null {
  const dialogs = useDialogs()
  const recipients = routineRecipients(routine)
  const allowed = unattendedRecipients(routine)
  if (!recipients.length) return null
  if (allowed.length) return <p>Sends to {allowed.join(', ')} without asking. <button type="button" className="write__link" onClick={() => onSet(false)}>Ask before sending</button></p>
  async function ask(): Promise<void> {
    const reads = routine.steps.some((s) => s.type === 'read_mail') ? ' This routine reads your mail, so what is in that mail could reach these addresses.' : ''
    const text = `Let "${nameOf(routine.name)}" send to ${recipients.join(', ')} without asking?${reads} Changing its steps or recipients withdraws this.`
    if (await dialogs.confirm(text, { yes: 'Send without asking' })) onSet(true)
  }
  return <p>Asks before it sends. <button type="button" className="write__link" onClick={() => void ask()}>Allow sending without asking</button></p>
}

interface ListProps {
  /** The host runs schedules, so on or off means something. */
  scheduled: boolean
  phone: boolean
  rows: RoutineOverview['rows']
  openId?: string
  onOpen: (id: string) => void
  onNew: () => void
  onDelete: (id: string) => void
  onImport: (file: File) => void
  onExport: () => void
}

/** The side panel's list. Deleting asks first: a removed routine and its run records cannot be brought back. */
function RoutineList({ scheduled, phone, rows, openId, onOpen, onNew, onDelete, onImport, onExport }: ListProps): React.JSX.Element {
  const dialogs = useDialogs()
  async function remove(id: string, name: string): Promise<void> {
    if (await dialogs.confirm(`Delete "${name}" with its run records? This cannot be undone.`, { yes: 'Delete' })) onDelete(id)
  }
  return (
    <>
      {!phone && <button type="button" className="plan-primary" onClick={onNew}>New routine</button>}
      <ul className="write__rows" aria-label="Routines">
        {rows.map((r) => (
          <li key={r.id} className="plan-row">
            <div className="write__rowmain">
              <button type="button" className="write__link plan-row__name" aria-current={r.id === openId ? 'true' : undefined} onClick={() => onOpen(r.id)}>{nameOf(r.name)}</button>
              <div className="write__reason">{scheduled && (r.on ? 'On · ' : 'Off · ')}{r.schedule}{r.waiting > 0 ? ` · ${r.waiting} waiting` : ''}</div>
            </div>
            {!phone && <IconButton label={`Delete ${nameOf(r.name)}`} icon="close" onClick={() => void remove(r.id, nameOf(r.name))} />}
          </li>
        ))}
      </ul>
      {!phone && <>
      <label className="write__form">Import routines
        <input type="file" accept=".json,application/json" aria-label="Import routines" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) onImport(file) }} />
      </label>
      {rows.length > 0 && <button type="button" className="write__link" onClick={onExport}>Export all</button>}
      </>}
    </>
  )
}

function Settings({ desktop, connection, onDeleteAll, paused, onPause }: { desktop: boolean; connection: RoutinesAppProps['connection']; onDeleteAll: () => void; paused: boolean; onPause: (paused: boolean) => void }): React.JSX.Element {
  const dialogs = useDialogs()
  async function remove(): Promise<void> {
    if (await dialogs.confirm('Delete every routine and run record kept here? This cannot be undone.', { yes: 'Delete' })) onDeleteAll()
  }
  return (
    <>
      {connection && <ConnectionSettings value={connection.value} onSave={connection.onSave} onForget={connection.onForget} showWeb={false} />}
      <section aria-label="Your data">
        <h3>Your data</h3>
        <p className="write__muted">{desktop
          ? 'Routines, run records and saved notes are files on this computer. Run records can hold page and mail text, and are kept for 90 days, at most 200 for each routine. A run fetches the pages and sends the searches its steps name, reads mail from your mail server, gives its model steps to your model provider and sends email through your mail account.'
          : 'Your routines, run records and AI key are kept in this browser. Test and Run now send the text of model steps to your model provider. This page reads no other sites and sends no email.'}
          {' '}Chat sends your message and the open routine to your model provider; asking about a run also sends its recent runs, which can include page or mail text. Editing by hand sends nothing. <a href={PRIVACY_URL} target="_blank" rel="noreferrer">Privacy Policy</a></p>
      </section>
      {desktop && <p><button type="button" className="write__link" onClick={() => onPause(!paused)}>{paused ? 'Resume routines' : 'Pause all routines'}</button></p>}
      <button type="button" className="write__link" onClick={() => void remove()}>Delete all routines</button>
    </>
  )
}
