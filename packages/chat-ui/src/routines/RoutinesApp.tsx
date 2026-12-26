import { useCallback, useEffect, useRef, useState } from 'react'
import { readableError, safeStorage } from '../shared-ui/safe-storage'
import { focusIsAdrift } from '../shared-ui/focus-keeper'
import { createRoutine, routineChangeBatch, routineOverview, routineStatusLine, latestRoutineChange, routineProblems, routineStepCards, startRoutine, allowSending, routineRecipients, unattendedRecipients, freeRoutineName, routineDocumentMarkdown, type Routine, type RoutineOperation, type RoutineStarter, type RoutineOverview, type EmailMeStatus, type RoutineRun, PRIVACY_URL } from '@buildaharness/aielia'
import type { AppId } from '../app-switch'
import { saveFile } from '../save-file'
import { exportText, SAVE_AS_CHOICES, type TextFormat } from '../shared-ui/export-document'
import { useFilePicker } from '../shared-ui/useFilePicker'
import { AppShell } from '../shared-ui/AppShell'
import { currentLayout, useLayout } from '../shared-ui/useLayout'
import { useRoutineChat } from './useRoutineChat'
import { DialogProvider, useDialogs } from '../shared-ui/dialogs'
import { RowMenu } from '../shared-ui/RowMenu'
import { UndoRedo } from '../shared-ui/UndoRedo'
import { ViewTabs } from '../shared-ui/ViewTabs'
import { SpendBadge } from '../shared-ui/SpendBadge'
import { EditableText } from '../shared-ui/EditableText'
import { ConnectionSettings } from '../shared-ui/ConnectionSettings'
import type { Connection } from '../shared-ui/connection'
import type { RoutinesServices } from './routines-services'
import { ScheduleEditor } from './ScheduleEditor'
import { StepList } from './StepList'
import { watchRoutineChanges } from './changes'
import { RunsPanel } from './RunsPanel'
import { WaitingPanel } from './WaitingPanel'
import { useSending, useWaitingNotes, noteWaiting } from './sending'
import { KEEP_DRAFT } from '../shared-ui/drafts'
import { readableRun } from './reasons'
import { TryOut } from './TryOut'
import { EmptyState, Starters } from './EmptyState'
import { focusLost } from './focus'
import '../planner/plan.css'
import './routines.css'
import { DeleteAll } from '../shared-ui/DeleteAll'
import { forgetScreen } from '../shared-ui/forget-screen'

const LIST_ICON = 'M4 5h16M4 12h10M4 19h13'
const WAITING_ICON = 'M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18'
/** The open routine's own icon, so that the phone's bar does not show the list's twice. */
const ROUTINE_ICON = 'M6 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4M18 17a2 2 0 1 0 0 4 2 2 0 0 0 0-4M6 7v8a4 4 0 0 0 4 4h6M11 5h9M11 9h6'
const SETTINGS_ICON = 'M4 7h10M18 7h2M4 17h2M10 17h10M14 4v6M6 14v6'

export interface RoutinesAppProps {
  services: RoutinesServices
  appSwitch?: (target: AppId) => void
  /** The page's own connection. A host with its own leaves it out. */
  connection?: { value: Connection; onSave: (c: Connection) => void; onForget?: () => void }
  /** All data was just deleted: the host forgets what it holds of its own. */
  onDeleted?: () => void
  /** A standing note above the screen (the sample says what it is). */
  notice?: React.ReactNode
  /** The screen is inside the desktop app, over the computer's own routines; otherwise it is the web page. */
  desktop?: boolean
  /** The host's own settings, such as starting with the computer. */
  appSettings?: React.ReactNode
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
  /** When each routine that is on comes due next. */
  next: Record<string, number>
  /** The newest change of each routine that can be undone, made here by hand or in chat. */
  undoable: Record<string, string>
}

const SECTIONS = [['steps', 'Steps'], ['runs', 'Runs']] as const
const nameOf = (name: string): string => name.trim() || 'Untitled routine'

const UNNAMED = /^New routine( \d+)?$/
/** The routine last looked at: a reload, or coming back from another app, opens it again. */
const OPEN_KEY = 'aielia-routines.open'

/** Saving or leaving a name or description with the keyboard puts it back on that text, not on nothing. */
function keepFocus(e: React.KeyboardEvent<HTMLElement>): void {
  const at = e.target as HTMLElement
  if (!(e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey)) || !at.matches('input, textarea')) return
  const box = e.currentTarget
  setTimeout(() => box.querySelector<HTMLElement>('[role="button"]')?.focus())
}

/** The Routines screen's frame: the routine list, the open routine and settings. */
export function RoutinesApp(props: RoutinesAppProps): React.JSX.Element {
  // the frame provides the dialogs, so the screen that asks them sits inside its own provider
  return <DialogProvider><RoutinesScreen {...props} /></DialogProvider>
}

function RoutinesScreen({ services, appSwitch, connection, onDeleted, notice: standing, desktop, appSettings }: RoutinesAppProps): React.JSX.Element {
  const { store } = services
  const dialogs = useDialogs()
  const [loaded, setLoaded] = useState<Loaded | undefined>()
  const [openId, setOpenId] = useState<string | undefined>(() => safeStorage.getItem(OPEN_KEY) ?? undefined)
  const [error, setError] = useState<string | undefined>()
  const [notice, setNotice] = useState<string | undefined>()
  const [section, setSection] = useState<'steps' | 'runs'>('steps')
  // the editor the main button asked to be opened: a step's, or without one the schedule's
  const [wanted, setWanted] = useState<{ routine: string; step?: string } | undefined>()
  // which routines a run or test a button started is under way for
  const [running, setRunning] = useState<ReadonlySet<string>>(new Set())
  // a test goes on as if the watched page had changed, so that the steps after the question are seen
  const [pretendChanged, setPretendChanged] = useState(true)
  // why an Approve, Edit or Discard of a run did not do what was asked: kept outside the screen, which may be gone when it is known
  const waitingNotes = useWaitingNotes()
  // the run a button just made is shown opened, so a test's email is in front of the person
  const [justRan, setJustRan] = useState<string | undefined>()

  // only the newest read is shown: a tick, a focus and a change can each start one
  const reads = useRef(0)
  const refresh = useCallback(async (): Promise<void> => {
    const read = ++reads.current
    const { items, damaged } = await store.list()
    // reasons are put into words here, once, for the status line, the list and the run records alike
    const runs: RoutineRun[] = (await Promise.all(items.map(async (r) => (await store.runsOf(r.id)).map((made) => readableRun(r, made))))).flat()
    const runner = services.runner()
    const offReasons: Record<string, string> = {}
    const next: Record<string, number> = {}
    for (const r of items) {
      const at = desktop && r.on ? await runner.nextAt(r.id) : undefined
      if (at !== undefined) next[r.id] = at
      const reason = r.on ? undefined : await runner.switchedOffReason(r.id)
      if (reason) offReasons[r.id] = reason
    }
    const undoable: Record<string, string> = {}
    for (const r of items) {
      const actionId = await latestRoutineChange({ store, log: services.log }, r.id)
      if (actionId) undoable[r.id] = actionId
    }
    const state: Loaded = { routines: items, runs, view: routineOverview(items, runs, Date.now()), damaged: damaged.length, spend: await services.spend(), offReasons, paused: await runner.paused(), next, undoable }
    if (read === reads.current) setLoaded(state)
  }, [store, services, desktop])

  /** What was said about the last thing done no longer applies to what is on screen. */
  const dismiss = useCallback((): void => {
    setError(undefined)
    setNotice(undefined)
  }, [])
  const settle = useCallback((task: () => Promise<void>): Promise<string | undefined> => {
    setError(undefined)
    setNotice(undefined)
    return task().then(() => undefined, (e) => { setError(readableError(e)); return KEEP_DRAFT })
  }, [])
  const run = useCallback((task: () => Promise<void>): void => void settle(task), [settle])

  // a run cut off by a reload, a closed tab or a crash is ended first, so that it does not stay "Running"
  const reread = useCallback(async (): Promise<void> => {
    await services.recover?.()
    await refresh()
  }, [services, refresh])
  useEffect(() => run(reread), [run, reread])
  // a send started before this screen was closed and opened again shows its outcome when it ends
  const sending = useSending()
  useEffect(() => { refresh().catch(() => {}) }, [sending, refresh])
  // a run in the background or a change on the command line shows without reopening the screen
  useEffect(() => watchRoutineChanges(() => { reread().catch(() => {}) }), [reread])

  const view = loaded?.view
  const open = view?.rows.find((r) => r.id === openId) ?? view?.rows[0]
  const routine = loaded?.routines.find((r) => r.id === open?.id)
  // the routine on screen stays on screen when a re-read brings another one that sorts before it
  const shownId = open?.id
  // A routine that was just made is not in the rows until they are read again: it is not replaced by the first row meanwhile.
  const seen = useRef(openId)
  useEffect(() => {
    if (!shownId) return
    if (openId === shownId) {
      seen.current = openId
      safeStorage.setItem(OPEN_KEY, shownId)
    } else if (openId === undefined || seen.current === openId) setOpenId(shownId)
  }, [openId, shownId])
  const shownRef = useRef<string | undefined>(undefined)
  shownRef.current = routine?.id
  const notHere = {
    run: routine ? services.runner().missingHere(routine, 'person') : [],
    test: routine ? services.runner().missingHere(routine, 'test') : [],
  }

  /** Another routine always opens at its steps. */
  const openRoutine = (id: string): void => {
    if (id !== shownRef.current) {
      setSection('steps')
      dismiss()
    }
    setOpenId(id)
    // narrower than a desktop the list lies over the routine, so picking one puts the list away
    if (currentLayout() !== 'desktop') setGoTo({ tab: 'main' })
  }

  // A phone shows the list, run records and approvals only: no chat and no editing.
  const phone = useLayout() === 'phone'
  // beside the routine there is room for the list, so it starts open there
  const [goTo, setGoTo] = useState<{ tab: string; focus?: string; rest?: boolean } | undefined>(() => (currentLayout() === 'desktop' ? { tab: 'routines', rest: true } : undefined))
  // What was undone and can be made again, newest last; a new change forgets it.
  const [redoable, setRedoable] = useState<{ routineId: string; actionId: string }[]>([])
  const applied = (routineId: string): void => setRedoable((all) => all.filter((r) => r.routineId !== routineId))
  const chat = useRoutineChat({ services, routine, refresh, onOpen: (id) => { setOpenId(id); setSection('steps'); dismiss() }, onApplied: applied, canAddKey: !!connection })
  // Undo and Redo go away or wait while chat works, which drops the keyboard; it is given back afterwards
  const undoButton = useRef<HTMLButtonElement>(null)
  const redoButton = useRef<HTMLButtonElement>(null)
  const stepsTab = useRef<HTMLButtonElement>(null)
  // `before`: the list as it was at the press, so that an effect still pending from before the press does not take it
  const refocus = useRef<{ which: 'undo' | 'redo'; before: unknown }>(undefined)
  const lastAction = routine && loaded?.undoable[routine.id]
  const last = routine && lastAction ? { routineId: routine.id, actionId: lastAction } : undefined
  const undo = (): void => {
    if (!last) return
    refocus.current = { which: 'undo', before: redoable }
    setRedoable((all) => [...all, last])
    chat.undo(last.routineId, last.actionId, () => setRedoable((all) => all.filter((r) => r !== last)))
  }
  const again = [...redoable].reverse().find((u) => u.routineId === routine?.id)
  const redo = (): void => {
    if (!again) return
    refocus.current = { which: 'redo', before: redoable }
    setRedoable((all) => all.filter((u) => u !== again))
    chat.redo(again.routineId, again.actionId)
  }
  // the chat says what it did, so a chat reply also refreshes what was spent
  const replies = chat.column.busy
  useEffect(() => {
    if (replies || !refocus.current || refocus.current.before === redoable) return
    const [same, other] = refocus.current.which === 'undo' ? [undoButton, redoButton] : [redoButton, undoButton]
    // Undo leads to Redo and back: the one just pressed stays first only while there is more of it
    const to = same.current ?? other.current ?? stepsTab.current
    refocus.current = undefined
    if (focusIsAdrift()) to?.focus()
  })
  useEffect(() => { if (!replies) refresh().catch(() => {}) }, [replies, refresh])
  /** Where the chat is a column of its own, going to it would only close the list beside the routine. */
  const showChat = (): void => { if (currentLayout() !== 'desktop') setGoTo({ tab: 'chat' }) }
  const explain = (runId: string): void => {
    showChat()
    void chat.explain(runId)
  }

  const takenNames = async (): Promise<Set<string>> => new Set((await store.list()).items.map((r) => r.name))
  const create = (): void => run(async () => {
    const id = crypto.randomUUID()
    const name = freeRoutineName('New routine', await takenNames())
    await store.update(id, () => createRoutine({ id, name }))
    await refresh()
    openRoutine(id)
  })
  const remove = (id: string): void => run(async () => {
    await services.runner().remove(id)
    chat.forget(id)
    await refresh()
    // the menu that asked went with the routine: the keyboard goes to what is shown now
    setTimeout(() => { if (focusLost()) document.querySelector<HTMLElement>('.plan-title [role="button"], .plan-empty button, .plan-empty textarea')?.focus() })
  })
  /** Every edit is the same typed operations a chat change uses, logged so that it can be undone. */
  const change = (id: string, ops: RoutineOperation[]): Promise<unknown> => settle(async () => {
    const before = await store.get(id)
    const batch = routineChangeBatch({ store, log: services.log }, id)
    const preview = await batch.preview(ops)
    if (preview.status === 'rejected') throw new Error(`Not changed: ${preview.reasons.map((r) => r.reason).join('; ')}`)
    const result = await batch.apply(preview, { label: 'change by hand', confirmed: true })
    if (result.status === 'applied') applied(id)
    else if (result.status === 'failed') throw new Error(`Not changed: ${result.error}`)
    const after = await store.get(id)
    await refresh()
    if (before.status === 'ok' && before.value.on && after.status === 'ok' && !after.value.on) setNotice('Switched off: it no longer passes the checks.')
  })
  const switchOn = (id: string, on: boolean): void => run(async () => {
    await services.setOn(id, on)
    await refresh()
  })
  // the run just made takes the keyboard, where the button that started it was disabled or has gone with its menu
  const toRun = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!toRun.current || running.size > 0) return
    const summary = document.querySelector<HTMLElement>(`.routine-runs [data-run="${CSS.escape(toRun.current)}"] summary`)
    if (!summary) return
    toRun.current = undefined
    // a menu that closes hands the keyboard back to its own button: the run it asked for is still where to go
    if (focusLost() || document.activeElement?.closest('.routine-actions')) summary.focus()
  })
  const start = (id: string, task: () => Promise<void>): void => run(async () => {
    setRunning((all) => new Set(all).add(id))
    const name = loaded?.routines.find((r) => r.id === id)?.name ?? ''
    try {
      await task()
      const newest = (await store.runsOf(id)).sort((a, b) => b.startedAt - a.startedAt)[0]
      // another routine may be open by now: it is left as it is
      if (shownRef.current === id) {
        toRun.current = newest?.id
        setJustRan(newest?.id)
        setSection('runs')
      }
    } catch (e) {
      if (shownRef.current !== id) throw new Error(`${nameOf(name)}: ${e instanceof Error ? e.message : String(e)}`)
      // a refused run leaves no record to go to: the keyboard goes back to the menu it was asked from
      setTimeout(() => { if (focusLost()) document.querySelector<HTMLElement>('.plan-main .routine-actions summary')?.focus() })
      throw e
    } finally {
      setRunning((all) => new Set([...all].filter((other) => other !== id)))
      await refresh()
    }
  })
  const runNow = (id: string, trigger: 'person' | 'test'): void => start(id, () => services.runNow(id, trigger, { pretendChanged }))
  const addStarter = (starter: RoutineStarter): void => run(async () => {
    const id = crypto.randomUUID()
    const made = startRoutine(starter, id, Intl.DateTimeFormat().resolvedOptions().timeZone)
    const name = freeRoutineName(starter.name, await takenNames())
    await store.update(id, () => ({ ...made, name }))
    await refresh()
    setPicked(id)
    openRoutine(id)
  })
  /** A starter picked on a routine with no steps fills that routine, so no empty one is left behind. */
  const fill = (target: Routine, starter: RoutineStarter): void => run(async () => {
    const rename = UNNAMED.test(target.name) ? [{ op: 'update_routine' as const, name: freeRoutineName(starter.name, await takenNames()) }] : []
    setPicked(target.id)
    change(target.id, [...rename, ...starter.ops(Intl.DateTimeFormat().resolvedOptions().timeZone)])
  })
  /** A starter's buttons go once it is picked: the keyboard goes to the routine's name. */
  const title = useRef<HTMLHeadingElement>(null)
  const [picked, setPicked] = useState<string | undefined>()
  useEffect(() => {
    if (!picked || routine?.id !== picked || !routine.steps.length) return
    setPicked(undefined)
    title.current?.querySelector<HTMLElement>('[role="button"]')?.focus()
  }, [picked, routine])
  /** A change made on the Waiting panel; the screen is read again even when it was refused. */
  const act = (task: () => Promise<void>): Promise<unknown> => settle(async () => {
    try {
      await task()
    } finally {
      await refresh()
    }
  })
  const pause = (paused: boolean): void => run(async () => {
    await services.runner().pauseAll(paused)
    await refresh()
    setTimeout(() => { if (focusLost()) document.querySelector<HTMLElement>('.write__actions summary')?.focus() })
  })
  const setAllowance = (id: string, allow: boolean): void => void act(async () => {
    await store.update(id, (current) => current && allowSending(current, allow))
  })
  /** Whether the routine sends without asking. Allowing it is this click and its dialog, nothing else. */
  async function askToAllow(r: Routine): Promise<void> {
    const reads = r.steps.some((s) => s.type === 'read_mail') ? ' This routine reads your mail, so what is in that mail could reach these addresses.' : ''
    const text = `Let "${nameOf(r.name)}" send to ${routineRecipients(r).join(', ')} without asking?${reads} Changing its steps or recipients withdraws this.`
    // a title puts the keyboard on Cancel, so that Enter alone grants nothing
    if (await dialogs.confirm(text, { yes: 'Send without asking', title: 'Send without asking?' })) setAllowance(r.id, true)
  }
  async function removeAsked(id: string, name: string): Promise<void> {
    if (await dialogs.confirm(`Delete "${name}" with its run records? This cannot be undone.`, { yes: 'Delete' })) remove(id)
  }
  const exportRoutines = (ids: string[] | undefined, file: string): void => run(async () => {
    await saveFile(file, await store.exportItems(ids), 'application/json')
  })
  /** The chosen routines (all, when none are named) as a document to read. */
  const saveRoutines = (format: TextFormat, ids: string[] | undefined): void => run(async () => {
    const chosen = (loaded?.routines ?? []).filter((r) => !ids || ids.includes(r.id))
    await exportText(format, routineDocumentMarkdown(chosen), { title: chosen.length === 1 ? chosen[0]!.name : 'Aielia routines', generator: 'Aielia Routines' })
  })
  /** This page runs no schedules: the routine goes to the computer as a file, with the command that reads it in. */
  const moveToComputer = (id: string): void => run(async () => {
    if (await saveFile('aielia-routine.json', await store.exportItems([id]), 'application/json')) setNotice('Downloaded aielia-routine.json. On your computer, run "aielia routines import aielia-routine.json", or use Import routines in the Aielia app. It arrives switched off.')
  })
  // the steps a test here cannot do but a pasted text can stand in for; offered when nothing else is in the way
  const readers = routine?.steps.filter((s) => (s.type === 'fetch_page' || s.type === 'web_search' || s.type === 'read_mail')
    && services.runner().missingHere({ ...routine, steps: [s] }, 'test').length > 0) ?? []
  const tryable = readers.length > 0 && !!routine && services.runner().missingHere({ ...routine, steps: routine.steps.filter((s) => !readers.includes(s)) }, 'test').length === 0
  const canTest = notHere.test.length === 0
  const tested = !!routine && !!loaded?.runs.some((r) => r.routineId === routine.id && r.revision === routine.revision && r.trigger === 'test' && r.state === 'done')
  const hasSteps = !!routine && routine.steps.length > 0
  const blocked = !phone && notHere.run.length > 0
  // The first thing still missing: an incomplete routine's main button goes to it.
  const missing = routine && routineProblems(routine)[0]
  const missingStep = missing?.stepId ? routineStepCards(routine!).findIndex((c) => c.id === missing.stepId) + 1 : 0
  const finish = (): void => {
    setSection('steps')
    dismiss()
    setWanted({ routine: routine!.id, step: missing!.stepId })
  }
  const statusOf = (r: Routine): string =>
    routineStatusLine(r, loaded!.runs, { now: Date.now(), scheduled: !!desktop, paused: loaded!.paused, next: loaded!.next[r.id] })
  const waitingRuns = (loaded?.runs ?? [])
    .filter((r) => r.state === 'waiting_for_approval')
    .flatMap((r) => { const owner = loaded!.routines.find((x) => x.id === r.routineId); return owner ? [{ run: r, routine: owner }] : [] })
  const importFile = (file: File): void => run(async () => {
    const { added, refused } = await store.importItems(await file.text())
    await refresh()
    if (added[0]) openRoutine(added[0].id)
    const why = refused.length ? ` Refused: ${refused.join('; ')}` : ''
    setNotice(added.length ? `Imported ${added.length}, switched off.${why}` : `Nothing was imported.${why}`)
  })
  const exportAll = (): void => exportRoutines(undefined, 'aielia-routines.json')
  const deleteAll = (): void => run(async () => {
    await services.deleteAllData()
    chat.reset()
    forgetScreen('routines')
    setOpenId(undefined)
    await refresh()
    onDeleted?.()
  })

  return (
    <AppShell
      app="routines"
      notice={standing}
      goTo={goTo}
      onTab={dismiss}
      chat={phone ? undefined : { ...chat.column, toolbar: chat.toolbar, onLineAction: () => setGoTo({ tab: 'settings', focus: '.write__panel input[type="password"]' }) }}
      appSwitch={appSwitch}
      actions={desktop && loaded && (
        <RowMenu label="Routines menu">
          <button type="button" onClick={() => pause(!loaded.paused)}>{loaded.paused ? 'Resume routines' : 'Pause all routines'}</button>
        </RowMenu>
      )}
      store={safeStorage}
      tabs={[{ id: 'routines', label: 'Routines', icon: LIST_ICON }, { id: 'waiting', label: view?.waiting ? `Waiting (${view.waiting})` : 'Waiting', icon: WAITING_ICON }, { id: 'settings', label: 'Settings', icon: SETTINGS_ICON }]}
      mainTab={{ label: 'Routine', icon: ROUTINE_ICON }}
      className="routines"
      spend={view && <SpendBadge usd={loaded!.spend.usd} byType={loaded!.spend.byType} hostName={desktop ? 'app' : 'browser'} />}
      // nothing on, waiting or paused: the status line has nothing to say and is not drawn; the badge is the one spend figure
      status={view && (view.waiting > 0 || (desktop && (loaded!.paused || view.on > 0))) && (
        <span className="write__muted">
          {desktop && (loaded!.paused ? 'All paused' : view.on ? `Running from this app · ${view.on} on` : '')}
          {desktop && (loaded!.paused || view.on > 0) && view.waiting > 0 && ' · '}
          {view.waiting > 0 && <button type="button" className="write__link routine-waiting-count" onClick={() => setGoTo({ tab: 'waiting' })}>{view.waiting} waiting for you</button>}
        </span>
      )}
      panel={(tab) => tab === 'routines'
        ? <RoutineList statusOf={(id) => statusOf(loaded!.routines.find((r) => r.id === id)!)} phone={phone} rows={view?.rows ?? []} openId={open?.id} onOpen={openRoutine} onNew={create} onImport={importFile} onExport={exportAll} onSave={(format) => saveRoutines(format, undefined)} />
        : tab === 'waiting'
        ? <WaitingPanel services={services} waiting={waitingRuns} notes={waitingNotes} onNote={noteWaiting} act={act} />
        : <Settings appSettings={appSettings} services={services} desktop={!!desktop} connection={connection} onDeleteAll={deleteAll} />}
    >
      <div className="plan-main">
        {/* one line about what this place does not do; a routine that cannot run here says why instead */}
        {desktop
          ? <p className="write__muted routine-note" role="note">The same routines as <code>aielia routines</code>, run on schedule while the app or its tray icon is open.</p>
          : !blocked && <p className="write__muted routine-note" role="note">Schedules, other sites and email need Aielia on your computer.</p>}
        {/* stays in view: the change it answers may have been made far down the routine */}
        {error && <p role="alert" className="routine-message routine-message--error">{error}</p>}
        {notice && <p role="status" className="routine-message">{notice}</p>}
        {!!loaded?.damaged && <p role="alert">{loaded.damaged} stored routine(s) cannot be read. They were left as they are.</p>}
        {!loaded ? <p className="write__muted">Opening your routines…</p> : !open || !routine ? (
          phone
            ? <div className="plan-empty"><h2>No routine yet</h2><p className="write__muted">Make one on a computer.</p></div>
            : <EmptyState desktop={!!desktop} onSay={services.chat?.() ? (message) => { showChat(); chat.column.say(message) } : undefined} onStarter={addStarter} onNew={create} />
        ) : (
          <>
            {phone ? <><h2 className="plan-title">{nameOf(open.name)}</h2><p>{routine.description}</p></> : <>
            <h2 ref={title} className="plan-title" onKeyDown={keepFocus}>
              <EditableText draftKey={`routines:${routine.id}:name`} label="Routine name" value={open.name} placeholder="Untitled routine" onSave={(name) => change(routine.id, [{ op: 'update_routine', name }])} />
            </h2>
            <p onKeyDown={keepFocus}>
              <EditableText draftKey={`routines:${routine.id}:description`} label="Description" value={routine.description} placeholder="Add a description" allowEmpty multiline onSave={(description) => change(routine.id, [{ op: 'update_routine', description }])} />
            </p>
            </>}
            <p className="routine-status">{statusOf(routine)}</p>
            <div className="routine-actions">
              {phone ? (desktop && open.on && <button type="button" onClick={() => switchOn(routine.id, false)}>Turn off</button>) : <>
                {/* one button for the next step; the rest is in the menu */}
                {!hasSteps ? null : desktop && open.on
                  ? <button type="button" onClick={() => switchOn(routine.id, false)}>Turn off</button>
                  : missing
                    ? <button type="button" className="plan-primary" onClick={finish}>{missingStep > 0 ? `Complete step ${missingStep}` : 'Complete schedule and limits'}</button>
                  : !tested && canTest
                    ? <button type="button" className="plan-primary" disabled={running.has(routine.id) || open.problems.length > 0} onClick={() => runNow(routine.id, 'test')}>Test (sends nothing)</button>
                    : desktop
                      ? <button type="button" className="plan-primary" disabled={open.problems.length > 0} onClick={() => switchOn(routine.id, true)}>Turn on</button>
                      : <button type="button" className="plan-primary" onClick={() => moveToComputer(routine.id)}>Move to my computer</button>}
                <RowMenu label={`Actions for ${nameOf(open.name)}`}>
                  {hasSteps && ((desktop && open.on) || tested || !canTest) && <button type="button" disabled={running.has(routine.id) || open.problems.length > 0 || !canTest} onClick={() => runNow(routine.id, 'test')}>Test (sends nothing)</button>}
                  <button type="button" disabled={running.has(routine.id) || open.problems.length > 0 || notHere.run.length > 0} onClick={() => runNow(routine.id, 'person')}>Run now</button>
                  {desktop && !open.on && !tested && canTest && <button type="button" disabled={open.problems.length > 0} onClick={() => switchOn(routine.id, true)}>Turn on</button>}
                  {desktop && routineRecipients(routine).length > 0 && (unattendedRecipients(routine).length
                    ? <button type="button" onClick={() => setAllowance(routine.id, false)}>Ask before sending</button>
                    : <button type="button" onClick={() => void askToAllow(routine)}>Allow sending without asking</button>)}
                  {!desktop && missing && <button type="button" onClick={() => moveToComputer(routine.id)}>Move to my computer</button>}
                  <button type="button" onClick={() => exportRoutines([routine.id], 'aielia-routine.json')}>Export</button>
                  {SAVE_AS_CHOICES.map((c) => <button key={c.id} type="button" onClick={() => saveRoutines(c.id, [routine.id])}>{c.label}</button>)}
                  <button type="button" onClick={() => void removeAsked(routine.id, nameOf(open.name))}>Delete</button>
                </RowMenu>
              </>}
              {!phone && (canTest || tryable) && routine.steps.some((s) => s.type === 'changed_since_last') && (
                <label className="routine-pretend"><input type="checkbox" checked={pretendChanged} onChange={(e) => setPretendChanged(e.target.checked)} /> In a test, pretend the page changed</label>
              )}
              {running.has(routine.id) && <span role="status"> Running…</span>}
            </div>
            {blocked && (
              <p className="write__muted routine-note" role="note">{notHere.test.length > 0 ? `${notHere.test.join('; ').replace(/^./, (c) => c.toUpperCase())}.` : `It can be tested here, not run: ${notHere.run.join('; ')}.`}{!desktop && ' Aielia on your computer does more.'}</p>
            )}
            {!phone && tryable && open.problems.length === 0 && <TryOut key={routine.id} draftKey={`routines:${routine.id}:try`} steps={readers} compared={new Set(routine.steps.flatMap((s) => (s.type === 'changed_since_last' ? [s.input] : [])))} busy={running.has(routine.id)} onRun={(given, lastTime) => start(routine.id, () => services.tryOut(routine.id, given, { pretendChanged, ...(lastTime && { lastTime }) }))} />}
            {loaded.offReasons[routine.id] && <p role="alert">This routine was {loaded.offReasons[routine.id]}. See Runs for why.</p>}
            {open.problems.length > 0 && (
              <>
                <h3>Missing before it can {desktop ? 'be turned on' : 'run'}</h3>
                <ul>{[...new Set(open.problems)].map((p) => <li key={p}>{p}</li>)}</ul>
              </>
            )}
            {phone ? <>
              <ScheduleEditor key={`schedule-${routine.id}`} routine={routine} />
              <StepList key={routine.id} routine={routine} />
              <h3 className="routine-heading">Runs</h3>
              <RunsPanel routine={routine} runs={loaded.runs.filter((r) => r.routineId === routine.id)} onWaiting={() => setGoTo({ tab: 'waiting' })} />
            </> : <>
            {desktop && routineRecipients(routine).length > 0 && <p>{unattendedRecipients(routine).length ? `Sends to ${unattendedRecipients(routine).join(', ')} without asking.` : 'Asks before it sends.'}</p>}
            <ViewTabs label="Show" views={SECTIONS} value={section} firstRef={stepsTab} onPick={(next) => { setSection(next); dismiss() }}>
              <UndoRedo undoRef={undoButton} redoRef={redoButton} undoLabel="Undo last change" disabled={chat.column.busy} onUndo={last && undo} onRedo={again && redo} />
            </ViewTabs>
            {section === 'runs' ? (
              <RunsPanel
                routine={routine}
                runs={loaded.runs.filter((r) => r.routineId === routine.id)}
                onExplain={explain}
                onWaiting={() => setGoTo({ tab: 'waiting' })}
                opened={justRan}
                again={{
                  can: (r) => !running.has(routine.id) && open.problems.length === 0 && (r.trigger === 'test' ? notHere.test : notHere.run).length === 0,
                  run: (r) => runNow(routine.id, r.trigger === 'test' ? 'test' : 'person'),
                }}
              />
            ) : <>
            <ScheduleEditor key={`schedule-${routine.id}`} routine={routine} onChange={(ops) => change(routine.id, ops)} onCancel={dismiss} wanted={wanted?.routine === routine.id && !wanted.step} onOpened={() => setWanted(undefined)} />
            <StepList key={routine.id} routine={routine} onChange={(ops) => change(routine.id, ops)} onCancel={dismiss} wanted={wanted?.routine === routine.id ? wanted.step : undefined} onOpened={() => setWanted(undefined)} />
            {routine.steps.length === 0 && <Starters onStarter={(s) => fill(routine, s)} />}
            </>}
            </>}
          </>
        )}
      </div>
    </AppShell>
  )
}

interface ListProps {
  /** The same status line the open routine shows. */
  statusOf: (id: string) => string
  phone: boolean
  rows: RoutineOverview['rows']
  openId?: string
  onOpen: (id: string) => void
  onNew: () => void
  onImport: (file: File) => void
  onExport: () => void
  onSave: (format: TextFormat) => void
}

/** The side panel's list. A routine's own actions are in its menu on the open screen; the list's are in one menu here. */
function RoutineList({ statusOf, phone, rows, openId, onOpen, onNew, onImport, onExport, onSave }: ListProps): React.JSX.Element {
  const picker = useFilePicker({ accept: '.json,application/json', label: 'Import routines', onFile: onImport })
  // an imported or newly opened routine may be far down a long list
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => { list.current?.querySelector('.is-open')?.scrollIntoView?.({ block: 'nearest' }) }, [openId, rows.length])
  return (
    <>
      {!phone && (
        <div className="routine-listbar">
          <button type="button" className="plan-primary" onClick={onNew}>New routine</button>
          <RowMenu label="Import and export">
            <button type="button" onClick={picker.pick}>Import routines</button>
            {rows.length > 0 && <button type="button" onClick={onExport}>Export all</button>}
            {rows.length > 0 && SAVE_AS_CHOICES.map((c) => <button key={c.id} type="button" onClick={() => onSave(c.id)}>{c.label} (all)</button>)}
          </RowMenu>
          {picker.input}
        </div>
      )}
      {phone && rows.length === 0 && <p className="write__muted">No routine yet. Make one on a computer.</p>}
      <ul ref={list} className="write__rows" aria-label="Routines">
        {rows.map((r) => (
          <li key={r.id} className={`routine-row${r.id === openId ? ' is-open' : ''}`}>
            <div className="write__rowmain">
              <button type="button" className="routine-plain routine-row__name" aria-current={r.id === openId ? 'true' : undefined} onClick={() => onOpen(r.id)}>{nameOf(r.name)}</button>
              <div className="write__reason">{statusOf(r.id)}{r.waiting > 0 ? ` · ${r.waiting} waiting` : ''}</div>
            </div>
          </li>
        ))}
      </ul>
    </>
  )
}

/** Shown only where the person's own address is known and mail can be sent. */
function EmailMeSwitch({ services }: { services: RoutinesServices }): React.JSX.Element | null {
  const [status, setStatus] = useState<EmailMeStatus | undefined>()
  const [error, setError] = useState<string | undefined>()
  useEffect(() => {
    let live = true
    services.runner().emailMe().then((s) => { if (live) setStatus(s) }, () => {})
    return () => { live = false }
  }, [services])
  if (!status?.address) return null
  const change = (on: boolean): void => {
    setError(undefined)
    const runner = services.runner()
    runner.setEmailMe(on).then(() => runner.emailMe()).then(setStatus, (e) => setError(e instanceof Error ? e.message : String(e)))
  }
  return (
    <section aria-label="When something waits">
      <h3>When something waits</h3>
      <label className="routine-emailme"><input type="checkbox" checked={status.on} onChange={(e) => change(e.target.checked)} /> Email me at {status.address}</label>
      <p className="write__muted">A short note when a scheduled run waits for your yes. It holds no routine, page or mail text.</p>
      {error && <p role="alert">{error}</p>}
    </section>
  )
}

function Settings({ services, desktop, connection, onDeleteAll, appSettings }: { appSettings?: React.ReactNode; services: RoutinesServices; desktop: boolean; connection: RoutinesAppProps['connection']; onDeleteAll: () => void }): React.JSX.Element {
  // saving disables the button just pressed: the keyboard goes back to the top of the connection
  const connectionBox = useRef<HTMLDivElement>(null)
  const saveConnection = (c: Connection): void => {
    connection!.onSave(c)
    setTimeout(() => { if (focusLost()) connectionBox.current?.querySelector('select')?.focus() })
  }
  return (
    <>
      {connection && <div ref={connectionBox}><ConnectionSettings value={connection.value} onSave={saveConnection} onForget={connection.onForget} showWeb={false} /></div>}
      <EmailMeSwitch services={services} />
      {appSettings}
      <section aria-label="Your data">
        <h3>Your data</h3>
        <p className="write__muted">{desktop
          ? 'Routines, run records and saved notes are files on this computer. Run records can hold page and mail text, and are kept for 90 days, at most 200 for each routine. A run fetches the pages and sends the searches its steps name, reads mail from your mail server, gives its model steps to your model provider and sends email through your mail account.'
          : 'Your routines, run records and AI key are kept in this browser. Test and Run now send the text of model steps to your model provider. This page reads no other sites and sends no email.'}
          {' '}Chat sends your message and the open routine to your model provider; asking about a run also sends its recent runs, which can include page or mail text. Editing by hand sends nothing. <a href={PRIVACY_URL} target="_blank" rel="noreferrer">Privacy Policy</a></p>
      </section>
      <DeleteAll className="write__dangerbtn routine-delete-all" label="Delete all routines" question={`Delete every routine and run record kept here? The Routines chat and the spending total${connection?.onForget ? ', and the AI key saved for Routines,' : ''} are removed too.${desktop ? ' Saved notes stay in the routines folder.' : ''} This cannot be undone.`} yes="Delete" onDeleteAll={onDeleteAll} />
    </>
  )
}
