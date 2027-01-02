import { t } from '../messages/plan'
import { useCallback, useEffect, useRef, useState } from 'react'
import { safeStorage } from '../shared-ui/safe-storage'
import { noteUnsaved, useSaveBeforeLeaving } from './leave-save'
import { useDraft, dropDrafts, KEEP_DRAFT, useDropDraftsOfRemoved } from '../shared-ui/drafts'
import { nextNumberedId } from '@buildaharness/runtime'
import { comparePlans, filterPlanTasks, moveUnfinishedOps, NO_PLAN_FILTER, planRefusalText, workplanView, type PlanRecordOp, type PlanRef, type PlanStoreService, type Workplan, type WorkplanSnapshot, type WorkplanTask } from '@buildaharness/aielia'
import type { AppId } from '../app-switch'
import { canSend, clearHandoff, incomingHandoff, sendToApp } from '../handoff'
import { AppShell } from '../shared-ui/AppShell'
import { ConnectionSpendSettings } from '../shared-ui/ConnectionSpendSettings'
import { useBackCloses } from '../shared-ui/back-layers'
import { useDialogs } from '../shared-ui/dialogs'
import { EditableText } from '../shared-ui/EditableText'
import { IconButton } from '../shared-ui/icons'
import { SpendBadge } from '../shared-ui/SpendBadge'
import { useLayout } from '../shared-ui/useLayout'
import { ViewTabs } from '../shared-ui/ViewTabs'
import { changedTasks, DecisionsPanel, ProposalPanel, ReviewIssues } from './ChatPanels'
import { usePlanChat } from './usePlanChat'
import type { Connection } from '../shared-ui/connection'
import { PlanFiles, YourData, type ImportTarget } from './Files'
import { HistoryPanel, nameOfVersion } from './History'
import { FilterBar } from './FilterBar'
import { CalendarSettings, headline, IssuesPanel, TaskDetails, TodayPanel, type Edit } from './Details'
import { StartPlan } from './StartPlan'
import { Graph } from './Graph'
import { localDay } from '../shared-ui/dates'
import { Outline } from './Outline'
import { stepPlan, useUndoKeys } from './useUndoKeys'
import { UndoRedo } from '../shared-ui/UndoRedo'
import { Timeline } from './Timeline'
import { takeReturnToConnection } from '../shared-ui/connection-return'
import { keepFocus, taskElement, viewButton } from './keep-focus'
import type { PlanServices } from './plan-services'
import { usePlansChangedElsewhere } from './plan-tabs'
import './plan.css'
import { forgetScreen } from '../shared-ui/forget-screen'

const OPEN_KEY = 'planner:open'
const PLANS_ICON = 'M4 5h16M4 12h10M4 19h13'
const READY_ICON = 'M5 12l5 5 9-10'
const DECISIONS_ICON = 'M6 4h12v16H6zM9 9h6M9 13h6'
const ISSUES_ICON = 'M12 4l9 16H3zM12 10v4M12 17v.5'
const HISTORY_ICON = 'M4 12a8 8 0 108-8 8 8 0 00-6 3M4 4v3h3M12 8v4l3 2'
const SETTINGS_ICON = 'M4 7h10M18 7h2M4 17h2M10 17h10M14 4v6M6 14v6'
const TASK_ICON = 'M6 4h12v16H6zM9 12l2 2 4-4'
const CHAT_ICON = 'M4 5h16v11H9l-5 4V5z'

const views = () => [['outline', t('viewOutline')], ['timeline', t('viewTimeline')], ['graph', t('viewGraph')]] as const
const nameOf = (title: string): string => title.trim() || t('untitledPlan')

export interface PlanAppProps {
  services: PlanServices
  appSwitch?: (target: AppId) => void
  /** The page's own connection. A host with its own (the desktop app, later) leaves it out. */
  connection?: { value: Connection; onSave: (c: Connection) => void; onForget?: () => void }
  /** All data was just deleted: the host forgets what it holds of its own (the connection) and builds the services again. */
  onDeleted?: () => void
  /** A standing note above the screen (the sample says what it is). */
  notice?: React.ReactNode
}

/** The Plan screen's frame: the plan list, the open plan's title, settings and the chat column. The tasks show as an outline, a timeline or a dependency graph, with a details box under either. */
export function PlanApp(props: PlanAppProps): React.JSX.Element {
  // Deleting everything starts the screen over, so no plan or chat line stays in memory.
  const [generation, setGeneration] = useState(0)
  return <PlanScreen key={generation} {...props} onDeleted={() => { setGeneration((n) => n + 1); props.onDeleted?.() }} />
}

function PlanScreen({ services, appSwitch, connection, onDeleted, notice }: PlanAppProps): React.JSX.Element {
  const { plans, settings } = services
  // On a phone one pane shows at a time: the task's details have a tab of their own and the graph is only looked at.
  const phone = useLayout() === 'phone'
  const [goTo, setGoTo] = useState<{ tab: string; focus?: string } | undefined>()
  const conn = services.connection
  const [list, setList] = useState<PlanRef[] | undefined>()
  const [plan, setPlan] = useState<Workplan | undefined>()
  const [error, setError] = useState<string | undefined>()
  const [cap, setCap] = useState<number | undefined>()
  const [capRead, setCapRead] = useState(false)
  const [model, setModel] = useState(conn.models.chat())
  const [, setSpendTick] = useState(0)
  // Task ids repeat between plans, so the chosen one is kept with its plan.
  // The chosen task and the view are kept like typed text, so they are there after another app and after a restart.
  const { value: chosenKept, set: keepChosen } = useDraft<{ plan: string; id: string } | null>('plan:chosen', null)
  const chosen = chosenKept ?? undefined
  const setChosen = (next: { plan: string; id: string } | undefined): void => keepChosen(next ?? null)
  const [reveal, setReveal] = useState<{ id: string } | undefined>()

  const { value: view, set: setView } = useDraft<'outline' | 'timeline' | 'graph'>('plan:view', 'outline')
  const [filtering, setFiltering] = useState(NO_PLAN_FILTER)
  const [barSlot, setBarSlot] = useState<HTMLDivElement | null>(null)
  const [comparing, setComparing] = useState<{ plan: string; version: WorkplanSnapshot } | undefined>()
  // A task another app asks for. It is outside text, so it is added only when the person says so.
  const [offered, setOffered] = useState(() => incomingHandoff('new_task'))

  const run = useCallback((task: () => Promise<void>): Promise<string | undefined> => {
    setError(undefined)
    return task().then(() => undefined, (e) => { setError(e instanceof Error ? e.message : String(e)); return KEEP_DRAFT })
  }, [])

  const show = useCallback(async (id: string | undefined): Promise<void> => {
    const all = await plans.list()
    const open = all.find((r) => r.id === id) ?? all[0]
    const loaded = open ? await plans.load(open.id) : undefined
    // Both at once, so the "no plan" screen never flashes while a plan is being read.
    setList(all)
    setReveal(undefined)
    setFiltering(NO_PLAN_FILTER)
    setPlan(loaded)
    await settings.setSetting(OPEN_KEY, open?.id)
  }, [plans, settings])

  useEffect(() => {
    run(async () => {
      const last = await settings.getSetting(OPEN_KEY)
      await show(typeof last === 'string' ? last : undefined)
      setCap((await conn.permissions.get()).spendCapUsd)
      setCapRead(true)
    })
  }, [conn, settings, show, run])
  useEffect(() => conn.spend.subscribe(() => setSpendTick((n) => n + 1)), [conn])

  useEffect(() => {
    if (takeReturnToConnection()) setGoTo({ tab: 'settings', focus: '.write__panel select[aria-label="Provider"]' })
  }, [])

  // Another tab wrote: the list and the open plan are read again, so this one does not work from what is gone. Typed text stays in its field.
  const openNow = useRef(plan)
  openNow.current = plan
  usePlansChangedElsewhere(() => {
    if (!list) return
    // Not through `run`, which would take away a message the person has yet to read.
    void (async () => {
      const all = await plans.list()
      const id = openNow.current?.id
      if (id === undefined || !all.some((r) => r.id === id)) {
        if (all.length > 0 || id !== undefined) await show(undefined)
        return
      }
      const fresh = await plans.load(id)
      setList(all)
      // A revision only goes up, so an older read that arrives late changes nothing.
      if (fresh) setPlan((open) => (open?.id === id && fresh.revision > open.revision ? fresh : open))
    })().catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
  })

  const create = (): void => void run(async () => show((await plans.create()).id))

  function rename(title: string): Promise<unknown> | undefined {
    if (!plan) return
    return run(async () => {
      const done = await plans.apply(plan.id, [{ op: 'update_plan', title: title.trim() }], { by: 'person', label: 'rename plan' })
      if (!done.ok) throw new Error(done.reasons.map((r) => r.reason).join('; '))
      await show(plan.id)
    })
  }

  const edit: Edit = async (label, ops) => {
    if (!plan) return false
    setError(undefined)
    const stored = noteUnsaved(plan.id, label, ops)
    try {
      const done = await plans.apply(plan.id, ops, { by: 'person', label })
      stored()
      if (!done.ok) throw new Error(planRefusalText(plan, done.reasons))
      setPlan((open) => (open?.id === done.plan.id ? done.plan : open))
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      return false
    }
  }
  // A refusal is about the plan as it was; a later change, from any view, ends it.
  useEffect(() => setError(undefined), [plan?.id, plan?.revision])
  useDropDraftsOfRemoved(plan?.id, plan ? [...plan.tasks, ...plan.links, ...Object.values(plan.record).flat()].map((x) => x.id) : [],
    (key, id) => key.startsWith(`plan:${plan!.id}:`) && key.split(':').slice(2).includes(id))
  useSaveBeforeLeaving(plan?.id, (label, ops) => void edit(label, ops))
  const selected = plan && chosen?.plan === plan.id ? chosen.id : undefined
  const showTask = (id: string): void => {
    if (!plan) return
    setChosen({ plan: plan.id, id })
    // A task asked for must not stay hidden behind a filter.
    setFiltering(NO_PLAN_FILTER)
    setReveal({ id })
    if (phone) setGoTo({ tab: 'task' })
  }

  function saveCap(usd: number | undefined): Promise<unknown> {
    return run(async () => {
      await conn.permissions.set({ ...(await conn.permissions.get()), spendCapUsd: usd })
      setCap(usd)
    })
  }

  const { chat, ...plannerChat } = usePlanChat({
    services,
    plan,
    selected,
    canAddKey: !!connection,
    model,
    onModel: (m) => run(async () => {
      await conn.models.setChat(m)
      setModel(conn.models.chat())
    }),
    createPlan: async () => {
      const { id } = await plans.create()
      await show(id)
      return id
    },
    // Only the plan on screen is replaced; another one opened meanwhile stays.
    refresh: async (id) => {
      const [all, fresh] = [await plans.list(), await plans.load(id)]
      setList(all)
      if (fresh) setPlan((open) => (open?.id === id ? fresh : open))
    },
  })
  // Nor does it outstay the person moving on: another view, another task, a message to the chat.
  useEffect(() => setError(undefined), [view, chosen, chat.busy])
  const { proposal } = plannerChat
  // A job started before this screen was closed and opened again shows what it changed when it ends.
  const openPlanId = plan?.id
  useEffect(() => {
    if (chat.busy || !openPlanId) return
    void plans.load(openPlanId).then((fresh) => { if (fresh) setPlan((open) => (open?.id === openPlanId ? fresh : open)) }, () => undefined)
  }, [chat.busy, openPlanId, plans])
  // On a phone the chat covers the plan, so new proposed changes bring the plan to the front.
  useEffect(() => { if (phone && proposal) setGoTo({ tab: 'main' }) }, [phone, proposal])
  const recordOp = (op: PlanRecordOp, ...args: string[]): Promise<unknown> => run(async () => {
    if (!plan) return
    const done = await plans.applyRecordOp(plan.id, op, ...args)
    if (!done.ok) throw new Error(done.reasons.map((r) => r.reason).join('; '))
    setPlan((open) => (open?.id === done.plan.id ? done.plan : open))
  })
  // A phone shows one pane: what went wrong with a file is said on the plan's, so that one is shown.
  const fileError = (message: string): void => {
    setError(message)
    if (phone) setGoTo({ tab: 'main' })
  }
  const importFile = (text: string, format: 'markdown' | 'json', target: ImportTarget): void => void run(async () => {
    if (target === 'open' && plan) {
      const done = await plans.importInto(plan.id, text, format)
      if (!done.ok) throw new Error(t('nothingWasImported', { reasons: done.reasons.map((r) => r.reason).join('; ') }))
      await show(plan.id)
    } else {
      const done = await plans.importNew(text, format)
      if (!done.ok) throw new Error(t('notImported', { reason: done.line === undefined ? done.reason : t('atLine', { line: String(done.line), reason: done.reason }) }))
      await show(done.plan.id)
    }
  }).then((failed) => { if (failed !== undefined && phone) setGoTo({ tab: 'main' }) })
  const deleteAll = (): void => void run(async () => {
    await services.deleteAllData()
    forgetScreen('plan')
    onDeleted?.()
  })
  const toolbar = (
    <div className="plan-toolbar" role="toolbar" aria-label={t('planWithAielia')}>
      <button type="button" className="plan-chip" disabled={chat.busy || !plan} onClick={() => void plannerChat.review()}>{t('reviewThePlan')}</button>
      <button type="button" className="plan-chip" disabled={chat.busy || !selected} onClick={() => void plannerChat.breakDown(selected!)}>{t('breakDownTheSelectedTask')}</button>
      <button type="button" className="plan-chip" disabled={chat.busy} onClick={() => {
        if (!chat.input.trim()) chat.onInput(`${t('draftPlanFor')} `)
        // On to the box, after the words already there.
        setTimeout(() => {
          const box = document.querySelector<HTMLTextAreaElement>('.write__compose textarea')
          box?.focus()
          box?.setSelectionRange(box.value.length, box.value.length)
        }, 0)
      }}>{t('draftAPlan')}</button>
    </div>
  )

  /** The starting screen's description goes to the chat, which a phone then shows: it may ask questions there. */
  const describe = (text: string): void => {
    if (phone) setGoTo({ tab: 'chat' })
    void plannerChat.describe(text)
  }
  const addFirst = (): void => {
    if (!plan) return
    void run(async () => {
      // Another tab may have added tasks to the plan this one shows as empty.
      const stored = await plans.load(plan.id)
      const id = nextNumberedId(new Set(stored?.tasks.map((t) => t.id)), (n) => `t${n}`)
      if (await edit('add task', [{ op: 'add_task', id, title: '' }])) setReveal({ id })
    })
  }

  const dismissOffer = (): void => { clearHandoff(); setOffered(undefined) }
  const addOffered = (): void => {
    if (!offered) return
    const { title, notes } = offered
    // Taken at once, so a second press does not add it twice.
    dismissOffer()
    run(async () => {
      const into = plan?.id ?? (await plans.create()).id
      const taskId = `t-${crypto.randomUUID().slice(0, 8)}`
      const done = await plans.apply(into, [{ op: 'add_task', id: taskId, title, ...(notes && { notes }) }], { by: 'person', label: 'add task' })
      if (!done.ok) throw new Error(done.reasons.map((r) => r.reason).join('; '))
      await show(into)
      setChosen({ plan: into, id: taskId })
      if (phone) setGoTo({ tab: 'task' })
    })
  }
  const openArticle = appSwitch && canSend('plan', 'write') ? (task: WorkplanTask): void => {
    const there = task.refs?.find((r) => r.app === 'write')
    const ref = there ?? { app: 'write', kind: 'article', id: `a-${crypto.randomUUID().slice(0, 8)}` }
    // The link is saved before leaving, so the task finds the same article again.
    void (there ? Promise.resolve(true) : edit('link article', [{ op: 'update_task', id: task.id, refs: [...(task.refs ?? []), ref] }]))
      .then((saved) => { if (saved) sendToApp('write', { action: 'open', ref, title: task.title }, appSwitch) })
  } : undefined

  const usage = conn.spend.snapshot()
  // Offered only when it would move something: overdue work with a start date recorded stays where it is.
  const movable = !!plan && workplanView(plan, localDay()).findings.some((f) => f.check === 'overdue') && moveUnfinishedOps(plan, localDay()).ops.length > 0

  const only = plan ? filterPlanTasks(plan, workplanView(plan, localDay()), filtering) : undefined
  const against = plan && comparing?.plan === plan.id ? comparing.version : undefined
  const comparison = plan && against ? comparePlans(plan, against.plan, localDay()) : undefined
  const slip = comparison && (comparison.endSlip === 0 ? t('endsSameDay') : comparison.endSlip > 0 ? t('endsLater', { count: comparison.endSlip }) : t('endsEarlier', { count: -comparison.endSlip }))

  const closeDetails = (): void => {
    setChosen(undefined)
    if (phone) setGoTo({ tab: 'main' })
    if (selected !== undefined) keepFocus(() => taskElement(selected), viewButton)
  }
  // A chosen task that is gone (undone, deleted) leaves no empty box behind.
  const shown = plan?.tasks.some((t) => t.id === selected) ? selected : undefined
  const details = plan && shown !== undefined && <TaskDetails key={`${plan.id}:${shown}`} plan={plan} taskId={shown} edit={edit} onClose={closeDetails} onArticle={openArticle} />

  // On a phone they are a tab of the shell, which Back already leaves.
  useBackCloses(!phone && !!details, closeDetails)

  // Escape closes the details from a row's button, a bar or a box. A field, a list or an open menu keeps the key for itself.
  const escape = useRef<() => void>()
  escape.current = details ? closeDetails : undefined
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented || (e.target as Element).closest?.('input, textarea, select, [role="dialog"], .write__pane--chat') || document.querySelector('details[open].outline__menu, .timeline__chart--linking')) return
      escape.current?.()
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [])

  return (
    <AppShell
      app="plan"
      className="plan-shell"
      notice={notice}
      appSwitch={appSwitch}
      store={safeStorage}
      tabs={[...(phone ? [{ id: 'task', label: t('tabTask'), icon: TASK_ICON }] : []), { id: 'plans', label: t('tabPlans'), icon: PLANS_ICON }, { id: 'ready', label: t('tabToday'), icon: READY_ICON }, { id: 'decisions', label: t('decisions'), icon: DECISIONS_ICON }, { id: 'issues', label: t('issues'), icon: ISSUES_ICON }, { id: 'history', label: t('history'), icon: HISTORY_ICON }, { id: 'settings', label: t('settings'), icon: SETTINGS_ICON }]}
      mainTab={{ label: t('tabPlan'), icon: PLANS_ICON }}
      chatIcon={CHAT_ICON}
      phoneBar={['task']}
      goTo={goTo}
      onTab={() => setError(undefined)}
      chat={{ ...chat, toolbar, onLineAction: () => {
        setGoTo({ tab: 'settings', focus: '.write__panel input[type="password"]' })
      } }}
      spend={<SpendBadge usd={conn.spentUsd()} tokens={usage.inputTokens + usage.outputTokens} byType={conn.spendByType()} hostName={services.hostName} />}
      panel={(tab) => <>{phone && error && <p role="alert">{error}</p>}{tab === 'task'
        ? (details || <p className="write__muted">{t('chooseATaskInThe')}</p>)
        : tab === 'plans'
        ? <><PlanList plans={list ?? []} openId={plan?.id} onOpen={(id) => run(() => show(id))} onNew={create} onDelete={(id) => run(async () => { await plans.remove(id); dropDrafts(`plan:${id}:`); plannerChat.forget(id); await settings.setSetting(`collapsed:${id}`, undefined); await show(plan?.id) })} /><PlanFiles plan={plan} onImport={importFile} onError={fileError} /></>
        : tab === 'ready' ? (plan ? <TodayPanel plan={plan} onShow={showTask} edit={edit} /> : <p className="write__muted">{t('noPlanIsOpen')}</p>)
        : tab === 'decisions' ? (plan ? <DecisionsPanel plan={plan} onOp={recordOp} /> : <p className="write__muted">{t('noPlanIsOpen')}</p>)
        : tab === 'issues' ? (plan ? <><h3>{t('issues')}</h3><IssuesPanel plan={plan} onShow={showTask} /><ReviewIssues plan={plan} busy={chat.busy} onShow={showTask} onFix={(id) => void plannerChat.fix(id)} onOp={recordOp} /></> : <p className="write__muted">{t('noPlanIsOpen')}</p>)
        : tab === 'history' ? (plan ? <HistoryPanel key={plan.id} plan={plan} plans={plans} run={run} comparing={against?.at} onCompare={(version) => { setComparing(version && { plan: plan.id, version }); if (version && view === 'graph') setView('outline'); if (version && phone) setGoTo({ tab: 'main' }) }} onPlan={(next) => setPlan((open) => (open?.id === next.id ? next : open))} /> : <p className="write__muted">{t('noPlanIsOpen')}</p>)
        : (
          <>
            {plan && <CalendarSettings key={plan.id} plan={plan} edit={edit} />}
            <ConnectionSpendSettings app="plan" ready={capRead} connection={connection?.value} onSaveConnection={connection?.onSave} onForgetConnection={connection?.onForget} capUsd={cap} onCap={saveCap} />
            <YourData busy={chat.busy} onDeleteAll={deleteAll} />
          </>
        )}</>}
    >
      <div className="plan-frame">
        <div className="plan-cols">
      <div className={`plan-main${plan && view === 'graph' ? ' plan-main--graph' : ''}`}>
        {error && <p role="alert">{error}</p>}
        {plannerChat.notKept && <p role="alert">{plannerChat.notKept}</p>}
        {offered && list && (
          <div className="plan-offer" role="region" aria-label={t('taskFromAnotherApp')}>
            <p>{t('addTo')}{' '}{plan ? `“${nameOf(plan.title)}”` : t('aNewPlan')}? <strong>{offered.title}</strong></p>
            {offered.notes && <p className="write__muted plan-offer__notes" tabIndex={0} aria-label={t('notes')}>{offered.notes}</p>}
            <button type="button" className="plan-primary" onClick={addOffered}>{t('addTask')}</button>{' '}
            <button type="button" className="write__link" onClick={dismissOffer}>{t('dismiss')}</button>
          </div>
        )}
        {!list ? <p className="write__muted">{t('openingYourPlans')}</p> : !plan ? (
          <div className="plan-empty">
            <h2>{t('noPlanYet')}</h2>
            <p className="write__muted">{t('aPlanIsATree')}</p>
            <StartPlan busy={chat.busy} onDescribe={describe} other={<button type="button" className="write__link" onClick={create}>{t('newPlan')}</button>} />
          </div>
        ) : (
          <>
            <h2 className="plan-title"><EditableText key={plan.id} draftKey={`plan:${plan.id}:title`} value={plan.title} onSave={rename} label={t('planTitle')} placeholder={t('untitledPlan')} allowEmpty /></h2>
            <p className="write__muted plan-headline">
              {headline(plan)}
              {!proposal && movable && <>{' '}<span className="plan-headline__move">· <button type="button" className="write__link plan-overdue" title={t('moveUnfinishedWorkToToday')} disabled={chat.busy} onClick={() => void plannerChat.moveToToday()}>{t('moveToToday')}</button></span></>}
            </p>
            {plan.tasks.length === 0 && !proposal ? (
              <div className="plan-empty">
                <EmptyPlanUndo plan={plan} plans={plans} onPlan={(next) => setPlan((open) => (open?.id === next.id ? next : open))} />
                <StartPlan busy={chat.busy} onDescribe={describe} other={<button type="button" className="write__link" onClick={addFirst}>{t('orAddTheFirstTask')}</button>} />
              </div>
            ) : (
              <>
            <div className="plan-bar">
              <ViewTabs label={t('view')} views={views()} value={view} onPick={(v) => { setReveal(undefined); setView(v) }} />
              {view !== 'graph' && <FilterBar plan={plan} filter={filtering} onFilter={setFiltering} />}
              <div className="plan-bar__view" ref={setBarSlot} />
            </div>
            {comparison && against && view !== 'graph' && (
              <p className="plan-compare">
                {t('comparedWith')}{' '}{nameOfVersion(against)}: {slip}{comparison.added ? t('added', { added: comparison.added }) : ''}{comparison.removed ? t('removed', { removed: comparison.removed }) : ''}{' '}
                <button type="button" className="write__link" onClick={() => { setComparing(undefined); keepFocus(viewButton) }}>{t('stopComparing')}</button>
              </p>
            )}
            {proposal && <ProposalPanel proposal={proposal} busy={chat.busy} onAccept={(ops) => void plannerChat.accept(ops).then(() => keepFocus(viewButton))} onReject={() => { plannerChat.dismissProposal(); keepFocus(viewButton) }} />}
            {view === 'outline' ? (
              <Outline key={plan.id} barSlot={barSlot} plan={plan} plans={plans} settings={settings} onPlan={(next) => setPlan((open) => (open?.id === next.id ? next : open))} selected={selected} marked={proposal && changedTasks(proposal)} onSelect={(id) => setChosen({ plan: plan.id, id })} reveal={reveal} only={only} onShowAll={() => setFiltering(NO_PLAN_FILTER)} compare={comparison} />
            ) : view === 'timeline' ? (
              <Timeline key={plan.id} barSlot={barSlot} plan={plan} plans={plans} settings={settings} onPlan={(next) => setPlan((open) => (open?.id === next.id ? next : open))} edit={edit} selected={selected} onSelect={(id) => setChosen({ plan: plan.id, id })} only={only} compare={comparison} />
            ) : (
              <Graph key={plan.id} barSlot={barSlot} onPlan={(next) => setPlan((open) => (open?.id === next.id ? next : open))} readOnly={phone} plan={plan} plans={plans} settings={settings} edit={edit} selected={selected} onSelect={(id) => setChosen({ plan: plan.id, id })} />
            )}
              </>
            )}
          </>
        )}
      </div>
          {!phone && details && <aside className="plan-dock" aria-label={t('taskDetails')}>{details}</aside>}
        </div>
      </div>
    </AppShell>
  )
}

/** A plan with no tasks shows none of the views, which hold Undo and Redo: they are here, so what was taken away can be brought back. */
function EmptyPlanUndo({ plan, plans, onPlan }: { plan: Workplan; plans: PlanStoreService; onPlan: (next: Workplan) => void }): React.JSX.Element {
  const [changed, setChanged] = useState(false)
  const [said, setSaid] = useState('')
  useEffect(() => {
    let live = true
    void plans.history(plan.id).then((h) => { if (live) setChanged(h.length > 0) }, () => undefined)
    return () => { live = false }
  }, [plans, plan.id, plan.revision])
  const step = (way: 'undo' | 'redo'): void => void stepPlan(plans, plan.id, way, setSaid, onPlan).catch((e) => setSaid(e instanceof Error ? e.message : String(e)))
  useUndoKeys(step)
  return (
    <>
      {changed && <div role="toolbar" aria-label={t('planChanges')}><UndoRedo onUndo={() => step('undo')} onRedo={() => step('redo')} /></div>}
      <p className="write__muted" role="status">{said}</p>
    </>
  )
}

/** The side panel's list of plans. Deleting asks first: a removed plan and its history cannot be brought back. */
function PlanList({ plans, openId, onOpen, onNew, onDelete }: { plans: PlanRef[]; openId?: string; onOpen: (id: string) => void; onNew: () => void; onDelete: (id: string) => Promise<unknown> }): React.JSX.Element {
  const dialogs = useDialogs()
  const add = useRef<HTMLButtonElement>(null)
  async function remove(r: PlanRef): Promise<void> {
    if (await dialogs.confirm(t('deleteWithItsHistoryAnd', { name: nameOf(r.title) }), { yes: t('delete'), danger: true })) void onDelete(r.id).then(() => keepFocus(() => add.current))
  }
  return (
    <>
      <button ref={add} type="button" className="plan-primary" onClick={onNew}>{t('newPlan')}</button>
      <ul className="write__rows" aria-label={t('plans')}>
        {plans.map((r) => (
          <li key={r.id} className="plan-row">
            <button type="button" className="write__link plan-row__name" aria-current={r.id === openId ? 'true' : undefined} onClick={() => onOpen(r.id)}>{nameOf(r.title)}</button>
            <IconButton label={t('delete2', { name: nameOf(r.title) })} icon="close" onClick={() => void remove(r)} />
          </li>
        ))}
      </ul>
    </>
  )
}
