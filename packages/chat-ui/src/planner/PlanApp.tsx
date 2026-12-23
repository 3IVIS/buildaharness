import { useCallback, useEffect, useState } from 'react'
import type { PlanRef, Workplan } from '@buildaharness/aielia'
import type { AppId } from '../app-switch'
import { AppShell } from '../shared-ui/AppShell'
import { ConnectionSpendSettings } from '../shared-ui/ConnectionSpendSettings'
import { useDialogs } from '../shared-ui/dialogs'
import { EditableText } from '../shared-ui/EditableText'
import { IconButton } from '../shared-ui/icons'
import { SpendBadge } from '../shared-ui/SpendBadge'
import { useChatColumn } from '../shared-ui/useChatColumn'
import type { WriteConnection } from '../write/write-config'
import { Outline } from './Outline'
import type { PlanServices } from './plan-services'
import './plan.css'

const OPEN_KEY = 'planner:open'
const PLANS_ICON = 'M4 5h16M4 12h10M4 19h13'
const SETTINGS_ICON = 'M4 7h10M18 7h2M4 17h2M10 17h10M14 4v6M6 14v6'
const CHAT_ICON = 'M4 5h16v11H9l-5 4V5z'

const nameOf = (title: string): string => title.trim() || 'Untitled plan'

export interface PlanAppProps {
  services: PlanServices
  appSwitch?: (target: AppId) => void
  /** The page's own connection. A host with its own (the desktop app, later) leaves it out. */
  connection?: { value: WriteConnection; onSave: (c: WriteConnection) => void; onForget?: () => void }
}

/** The Plan screen's frame: the plan list, the open plan's title, settings and the chat column. The tasks show as an outline; other views come later. */
export function PlanApp({ services, appSwitch, connection }: PlanAppProps): React.JSX.Element {
  const { plans, settings } = services
  const conn = services.connection
  const [list, setList] = useState<PlanRef[] | undefined>()
  const [plan, setPlan] = useState<Workplan | undefined>()
  const [error, setError] = useState<string | undefined>()
  const [cap, setCap] = useState<number | undefined>()
  const [model, setModel] = useState(conn.models.chat())
  const [, setSpendTick] = useState(0)

  const run = useCallback((task: () => Promise<void>): void => {
    setError(undefined)
    task().catch((e) => setError(e instanceof Error ? e.message : String(e)))
  }, [])

  const show = useCallback(async (id: string | undefined): Promise<void> => {
    const all = await plans.list()
    const open = all.find((r) => r.id === id) ?? all[0]
    setList(all)
    setPlan(open ? await plans.load(open.id) : undefined)
    await settings.setSetting(OPEN_KEY, open?.id)
  }, [plans, settings])

  useEffect(() => {
    run(async () => {
      const last = await settings.getSetting(OPEN_KEY)
      await show(typeof last === 'string' ? last : undefined)
      setCap((await conn.permissions.get()).spendCapUsd)
    })
  }, [conn, settings, show, run])
  useEffect(() => conn.spend.subscribe(() => setSpendTick((n) => n + 1)), [conn])

  const create = (): void => run(async () => show((await plans.create()).id))

  function rename(title: string): void {
    if (!plan) return
    run(async () => {
      const done = await plans.apply(plan.id, [{ op: 'update_plan', title: title.trim() }], { by: 'person', label: 'rename plan' })
      if (!done.ok) throw new Error(done.reasons.map((r) => r.reason).join('; '))
      await show(plan.id)
    })
  }

  function saveCap(usd: number | undefined): void {
    run(async () => {
      await conn.permissions.set({ ...(await conn.permissions.get()), spendCapUsd: usd })
      setCap(usd)
    })
  }

  const chat = useChatColumn({
    // Honest until the harness steps: nothing is sent to a model from this column yet.
    send: async () => ({ text: 'I cannot work on the plan from this chat yet. You can still create and name plans by hand.' }),
    model,
    suggestions: conn.models.suggestions,
    onModel: (m) => run(async () => {
      await conn.models.setChat(m)
      setModel(conn.models.chat())
    }),
    emptyText: 'The plan chat is not ready yet.',
    inputPlaceholder: 'Message Aielia',
  })

  const usage = conn.spend.snapshot()

  return (
    <AppShell
      app="plan"
      appSwitch={appSwitch}
      store={window.localStorage}
      tabs={[{ id: 'plans', label: 'Plans', icon: PLANS_ICON }, { id: 'settings', label: 'Settings', icon: SETTINGS_ICON }]}
      mainTab={{ label: 'Plan', icon: PLANS_ICON }}
      chatIcon={CHAT_ICON}
      chat={chat}
      status={<SpendBadge usd={conn.spentUsd()} tokens={usage.inputTokens + usage.outputTokens} byType={conn.spendByType()} hostName={services.hostName} />}
      panel={(tab) => tab === 'plans'
        ? <PlanList plans={list ?? []} openId={plan?.id} onOpen={(id) => run(() => show(id))} onNew={create} onDelete={(id) => run(async () => { await plans.remove(id); await settings.setSetting(`collapsed:${id}`, undefined); await show(plan?.id) })} />
        : <ConnectionSpendSettings connection={connection?.value} onSaveConnection={connection?.onSave} onForgetConnection={connection?.onForget} capUsd={cap} onCap={saveCap} />}
    >
      <div className="plan-main">
        {error && <p role="alert">{error}</p>}
        {!list ? <p className="write__muted">Opening your plans…</p> : !plan ? (
          <div className="plan-empty">
            <h2>No plan yet</h2>
            <p className="write__muted">A plan is a tree of tasks with the dependencies between them. It is kept on this device.</p>
            <button type="button" className="plan-primary" onClick={create}>New plan</button>
          </div>
        ) : (
          <>
            <h2 className="plan-title"><EditableText key={plan.id} value={plan.title} onSave={rename} label="Plan title" placeholder="Untitled plan" allowEmpty /></h2>
            <Outline key={plan.id} plan={plan} plans={plans} settings={settings} onPlan={(next) => setPlan((open) => (open?.id === next.id ? next : open))} />
          </>
        )}
      </div>
    </AppShell>
  )
}

/** The side panel's list of plans. Deleting asks first: a removed plan and its history cannot be brought back. */
function PlanList({ plans, openId, onOpen, onNew, onDelete }: { plans: PlanRef[]; openId?: string; onOpen: (id: string) => void; onNew: () => void; onDelete: (id: string) => void }): React.JSX.Element {
  const dialogs = useDialogs()
  async function remove(r: PlanRef): Promise<void> {
    if (await dialogs.confirm(`Delete "${nameOf(r.title)}" with its history and versions? This cannot be undone.`, { yes: 'Delete' })) onDelete(r.id)
  }
  return (
    <>
      <button type="button" className="plan-primary" onClick={onNew}>New plan</button>
      <ul className="write__rows" aria-label="Plans">
        {plans.map((r) => (
          <li key={r.id} className="plan-row">
            <button type="button" className="write__link plan-row__name" aria-current={r.id === openId ? 'true' : undefined} onClick={() => onOpen(r.id)}>{nameOf(r.title)}</button>
            <IconButton label={`Delete ${nameOf(r.title)}`} icon="close" onClick={() => void remove(r)} />
          </li>
        ))}
      </ul>
    </>
  )
}
