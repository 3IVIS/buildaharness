// The one way the stored plans of Aielia Plan are changed (plans/aielia_planner_plan.html, M2). Every change is saved at once, is one record
// in the shared change log (so it is one undo step), and waits for the earlier writes to the same plan. The revision only goes up, also
// through undo, so operations written against an older revision stay refused. Named `PlanStore…` because `PlanService` is the chat
// assistant's own. Pure: no node:* and no DOM imports.
import { adapterLogStore, addSnapshot, canonicalJson, createChangeLog, createOperationBatch, frozenCopy, nextNumberedId, restoreVersion, writeInTurn } from '@buildaharness/runtime'
import type { ChangeLog, MemoryAdapter, OperationBatch, RetentionRule, UndoOutcome } from '@buildaharness/runtime'
import { appendWorkplan, importWorkplan } from './exchange.js'
import { createWorkplan, readWorkplan } from './model.js'
import type { WorkplanImportResult } from './exchange.js'
import type { Workplan } from './model.js'
import { applyWorkplanOperations, workplanFromItems, workplanItems, workplanRules } from './operations.js'
import type { WorkplanAuthor, WorkplanItem, WorkplanOperation } from './operations.js'
import { recordOpsTable } from './_plan-ops-generated.js'
import { planStoreFor } from './plan-store.js'
import type { PlanBundle, PlanRef, WorkplanSnapshot } from './plan-store.js'

/** How many changes of one plan can be undone. */
export const PLAN_UNDO_LIMIT = 100

const RETENTION: RetentionRule<WorkplanSnapshot>[] = [
  { match: (s) => s.kind === 'named', max: 20 },
  { match: (s) => s.kind === 'before_restore', max: 5 },
]

export type PlanRecordList = keyof Workplan['record']
/** One entry for the record of a plan; `replaces` is the id of an entry of the same list. */
export interface PlanRecordChange {
  list: PlanRecordList
  text: string
  replaces?: string
}

export type PlanRecordOp = keyof ReturnType<typeof recordOpsTable<Workplan>>

export type PlanChangeResult =
  | { ok: true; plan: Workplan; changed: boolean }
  | { ok: false; stale: boolean; reasons: { index?: number; reason: string }[] }

export type PlanStepResult = { ok: true; plan: Workplan; label: string } | { ok: false; reason: string }

type Computed = { ok: true; plan: Workplan } | Extract<PlanChangeResult, { ok: false }>

const refused = (reason: string): Extract<PlanChangeResult, { ok: false }> => ({ ok: false, stale: false, reasons: [{ reason }] })
const byId = (a: { id: string }, b: { id: string }): number => a.id.localeCompare(b.id, 'en', { numeric: true })
/** Tasks and links are kept in id order (their place is `order`, not the array), so an undo gives back exactly what was there. */
const sorted = (plan: Workplan): Workplan => ({ ...plan, tasks: [...plan.tasks].sort(byId), links: [...plan.links].sort(byId) })
/** As it is stored: no undefined fields. */
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

export function createPlanStoreService(options: { memory: MemoryAdapter; now?: () => number }) {
  const { memory } = options
  const store = planStoreFor(memory)
  const now = options.now ?? Date.now
  const at = (): string => new Date(now()).toISOString()
  const logs = new Map<string, ReturnType<typeof makeLog>>()

  function writeRecord(plan: Workplan, changes: readonly PlanRecordChange[]): Computed {
    const record = { ...plan.record }
    for (const { list, text, replaces } of changes) {
      const trimmed = text.trim()
      if (!trimmed) return refused('an entry needs some text')
      const entries = record[list]
      if (replaces !== undefined && entries.some((e) => e.id === replaces)) record[list] = entries.map((e) => (e.id === replaces ? { ...e, text: trimmed, at: at() } : e))
      else if (!entries.some((e) => e.text === trimmed)) record[list] = [...entries, { id: nextNumberedId(entries.map((e) => e.id), (n) => `${list[0]}${n}`), text: trimmed, at: at() }]
    }
    return { ok: true, plan: { ...plan, record } }
  }

  async function load(planId: string): Promise<PlanBundle> {
    const bundle = await store.load(planId)
    if (!bundle) throw new Error(`There is no plan ${planId}.`)
    return bundle
  }

  function makeLog(planId: string) {
    const records = adapterLogStore(memory, { prefix: `planner:log:${planId}:`, retain: PLAN_UNDO_LIMIT })
    const itemsNow = async () => workplanItems((await load(planId)).plan)
    const log: ChangeLog<WorkplanItem> = createChangeLog<WorkplanItem>({
      kind: 'plan',
      store: records,
      now,
      subject: {
        read: async (id) => (await itemsNow()).find((i) => i.id === id)?.state ?? null,
        same: (a, b) => canonicalJson(a) === canonicalJson(b),
        // All the items of one change are saved in one write, so a change is never half there.
        async write(changes) {
          const bundle = await load(planId)
          const items = new Map(workplanItems(bundle.plan).map((i) => [i.id, i.state]))
          for (const c of changes) {
            if (c.to === null) items.delete(c.id)
            else items.set(c.id, c.to)
          }
          const next = sorted(workplanFromItems([...items].map(([id, state]) => ({ id, state })), bundle.plan.revision + 1))
          const read = readWorkplan(next)
          if (!read.ok) return changes.map((c) => ({ id: c.id, error: read.reason }))
          await store.save(planId, { ...bundle, plan: next })
          return changes.map((c) => ({ id: c.id }))
        },
      },
    })
    return { log, records }
  }

  function logFor(planId: string) {
    let found = logs.get(planId)
    if (!found) logs.set(planId, (found = makeLog(planId)))
    return found
  }

  const inTurn = <T>(planId: string, task: () => Promise<T>): Promise<T> => writeInTurn(store, planId, task)

  /** Logs and saves the difference between two plans. Call inside `inTurn`. */
  async function write(planId: string, before: Workplan, after: Workplan, label: string): Promise<PlanChangeResult> {
    const old = new Map(workplanItems(before).map((i) => [i.id, i.state]))
    const next = new Map(workplanItems(plain(after)).map((i) => [i.id, i.state]))
    const wanted = [...new Set([...old.keys(), ...next.keys()])]
      .filter((id) => canonicalJson(old.get(id) ?? null) !== canonicalJson(next.get(id) ?? null))
      .map((id) => ({ id, next: () => next.get(id) ?? null }))
    if (wanted.length === 0) return { ok: true, plan: before, changed: false }
    const { log } = logFor(planId)
    const result = await log.apply(await log.preview(wanted), { label, confirmed: true })
    if (result.status === 'failed') return refused(result.error)
    if (result.status === 'partial') return refused(result.failed.map((f) => `${f.id}: ${f.reason}`).join('; '))
    return { ok: true, plan: (await load(planId)).plan, changed: true }
  }

  /** A new change: after it there is nothing to redo. */
  async function change(planId: string, label: string, compute: (plan: Workplan) => Computed): Promise<PlanChangeResult> {
    const bundle = await load(planId)
    const computed = compute(bundle.plan)
    if (!computed.ok) return computed
    const done = await write(planId, bundle.plan, computed.plan, label)
    if (done.ok && done.changed && bundle.redo.length > 0) await store.save(planId, { ...(await load(planId)), redo: [] })
    return done
  }

  /** Call inside `inTurn`. */
  async function undoLatest(planId: string): Promise<PlanStepResult> {
    const { log } = logFor(planId)
    const last = await log.latestUndoable()
    if (!last) return { ok: false, reason: 'There is nothing to undo.' }
    // All or nothing: the log alone would restore the items it can and leave the rest.
    const check = await log.previewUndo(last.actionId)
    if (check.refused || check.conflicts.length > 0) return { ok: false, reason: 'The plan changed since; this cannot be undone.' }
    const outcome: UndoOutcome = await log.undo(last.actionId)
    if (outcome.conflicts.length > 0 || outcome.refused) return { ok: false, reason: 'The change could not be undone.' }
    const bundle = await load(planId)
    await store.save(planId, { ...bundle, redo: [...bundle.redo, last.actionId] })
    return { ok: true, plan: bundle.plan, label: last.label }
  }

  return {
    list: (): Promise<PlanRef[]> => store.list(),

    async load(planId: string): Promise<Workplan | undefined> {
      return (await store.load(planId))?.plan
    },

    create(title = ''): Promise<Workplan> {
      return writeInTurn(store, '#create', async () => {
        const id = nextNumberedId((await store.list()).map((r) => r.id), (n) => `p${n}`)
        await logFor(id).records.clear()
        const plan = createWorkplan(id, title)
        await store.save(id, { plan, snapshots: [], redo: [] })
        return plan
      })
    },

    /** A file's text as a new stored plan; a refused file stores nothing. */
    importNew(text: string, format: 'markdown' | 'json'): Promise<WorkplanImportResult> {
      return writeInTurn(store, '#create', async () => {
        const id = nextNumberedId((await store.list()).map((r) => r.id), (n) => `p${n}`)
        const read = importWorkplan(text, format, id)
        if (!read.ok) return read
        await logFor(id).records.clear()
        await store.save(id, { plan: sorted(plain(read.plan)), snapshots: [], redo: [] })
        return read
      })
    },

    /** A file's tasks added to a plan, as one undo step. */
    importInto(planId: string, text: string, format: 'markdown' | 'json'): Promise<PlanChangeResult> {
      return inTurn(planId, () =>
        change(planId, 'import', (plan) => {
          const read = importWorkplan(text, format, planId)
          if (!read.ok) return refused(read.line === undefined ? read.reason : `line ${read.line}: ${read.reason}`)
          return { ok: true, plan: sorted({ ...appendWorkplan(plan, read.plan), revision: plan.revision + 1 }) }
        }),
      )
    },

    /** Removes the plan, its versions and its change log. */
    remove(planId: string): Promise<void> {
      return inTurn(planId, async () => {
        await logFor(planId).records.clear()
        await store.remove(planId)
        logs.delete(planId)
      })
    },

    /** All or none, as one undo step (6.2). */
    apply(planId: string, ops: readonly unknown[], o: { by: WorkplanAuthor; label: string; baseRevision?: number }): Promise<PlanChangeResult> {
      return inTurn(planId, () => change(planId, o.label, (plan) => applyWorkplanOperations(plan, ops, o)))
    },

    /** One of the operations declared in design/plan-ops.app.json, on the record entries and issues. */
    applyRecordOp(planId: string, name: PlanRecordOp, ...args: string[]): Promise<PlanChangeResult> {
      return inTurn(planId, () =>
        change(planId, name, (plan) => {
          const op = recordOpsTable<Workplan>()[name] as (plan: Workplan, ...a: string[]) => { save?: Workplan }
          try {
            return { ok: true, plan: op(plan, ...args).save ?? plan }
          } catch (e) {
            return refused(e instanceof Error ? e.message : String(e))
          }
        }),
      )
    },

    /** What a review found, as one undo step. `merge` gets the plan as it is now, so what was dismissed meanwhile stays dismissed. */
    setIssues(planId: string, merge: (plan: Workplan) => Workplan['issues'], label: string): Promise<PlanChangeResult> {
      return inTurn(planId, () => change(planId, label, (plan) => ({ ok: true, plan: { ...plan, issues: merge(plan) } })))
    },

    /** Written by hand: the declared operations have no kind that adds to a list. */
    addRecordEntry(planId: string, list: PlanRecordList, text: string): Promise<PlanChangeResult> {
      return inTurn(planId, () => change(planId, `add to ${list}`, (plan) => writeRecord(plan, [{ list, text }])))
    },

    /**
     * Several record entries at once, as one undo step (what one chat message added, H2). `replaces` names the entry of that list the text
     * takes the place of; when there is no such entry the text is added, so nothing is lost. A text already in the list is left alone.
     */
    addRecordEntries(planId: string, entries: readonly PlanRecordChange[], label: string): Promise<PlanChangeResult> {
      return inTurn(planId, () => change(planId, label, (plan) => writeRecord(plan, entries)))
    },

    /** The changes that can be seen in the history, newest first. */
    async history(planId: string): Promise<{ label: string; at: string; undone: boolean }[]> {
      return (await logFor(planId).log.list()).map((r) => ({ label: r.label, at: r.at, undone: r.status === 'undone' }))
    },

    undo(planId: string): Promise<PlanStepResult> {
      return inTurn(planId, () => undoLatest(planId))
    },

    /** Takes back the change a chat reply made (resend), only if the plan has not been edited since: `revision` is the one it gave. */
    takeBack(planId: string, revision: number): Promise<PlanStepResult> {
      return inTurn(planId, async () => {
        if ((await load(planId)).plan.revision !== revision) return { ok: false, reason: 'The plan was edited since; the earlier change stays.' }
        return undoLatest(planId)
      })
    },

    /** The shared structured change over one plan: a model's operations, checked, previewed and applied as one undo step (6.2). */
    changeBatch(planId: string): OperationBatch<WorkplanItem, WorkplanOperation> {
      const batch = createOperationBatch<WorkplanItem, WorkplanOperation>({
        log: logFor(planId).log,
        read: async () => {
          const { plan } = await load(planId)
          return { items: workplanItems(plan), revision: String(plan.revision) }
        },
        rules: workplanRules('model'),
      })
      return {
        ...batch,
        apply: (preview, o) =>
          inTurn(planId, async () => {
            const result = await batch.apply(preview, o)
            // A new change: after it there is nothing to redo.
            if (result.status === 'applied') await store.save(planId, { ...(await load(planId)), redo: [] })
            return result
          }),
      }
    },

    redo(planId: string): Promise<PlanStepResult> {
      return inTurn(planId, async () => {
        const bundle = await load(planId)
        const actionId = bundle.redo.at(-1)
        const record = actionId === undefined ? undefined : await logFor(planId).records.get(actionId)
        if (!record) return { ok: false, reason: 'There is nothing to redo.' }
        const items = new Map(workplanItems(bundle.plan).map((i) => [i.id, i.state]))
        const entries = record.entries as { id: string; before: WorkplanItem | null; after: WorkplanItem | null }[]
        if (entries.some((e) => canonicalJson(items.get(e.id) ?? null) !== canonicalJson(e.before))) return { ok: false, reason: 'The plan changed since; this cannot be redone.' }
        for (const e of entries) {
          if (e.after === null) items.delete(e.id)
          else items.set(e.id, e.after)
        }
        const after = workplanFromItems([...items].map(([id, state]) => ({ id, state })), bundle.plan.revision)
        const done = await write(planId, bundle.plan, after, record.label)
        if (!done.ok) return { ok: false, reason: done.reasons[0]?.reason ?? 'The change could not be redone.' }
        await store.save(planId, { ...(await load(planId)), redo: bundle.redo.slice(0, -1) })
        return { ok: true, plan: done.plan, label: record.label }
      })
    },

    /** Saved versions, oldest first. */
    async snapshots(planId: string): Promise<WorkplanSnapshot[]> {
      return (await load(planId)).snapshots
    },

    saveSnapshot(planId: string, label?: string): Promise<void> {
      return inTurn(planId, async () => {
        const bundle = await load(planId)
        const snapshot: WorkplanSnapshot = { kind: 'named', ...(label?.trim() && { label: label.trim() }), at: at(), plan: frozenCopy(bundle.plan) }
        await store.save(planId, { ...bundle, snapshots: addSnapshot(bundle.snapshots, snapshot, RETENTION) })
      })
    },

    /** The present plan is saved as a version first; the restore itself is one undo step. */
    restoreSnapshot(planId: string, index: number): Promise<PlanChangeResult> {
      return inTurn(planId, async () => {
        const bundle = await load(planId)
        const restored = restoreVersion<WorkplanSnapshot, Workplan>(bundle.snapshots, index, {
          present: { kind: 'before_restore', at: at(), plan: frozenCopy(bundle.plan) },
          rules: RETENTION,
          restore: (s) => s.plan,
        })
        if (!restored.ok) return refused(restored.reason)
        const read = readWorkplan(restored.working)
        if (!read.ok) return refused(`that version could not be read: ${read.reason}`)
        await store.save(planId, { ...bundle, snapshots: restored.list })
        return change(planId, 'restore a version', (plan) => ({ ok: true, plan: { ...read.value, id: plan.id, revision: plan.revision } }))
      })
    },
  }
}

export type PlanStoreService = ReturnType<typeof createPlanStoreService>
