// The stored plans of Aielia Plan (plans/aielia_planner_plan.html, M2): the shared text store with this app's keys (`planner:index`,
// `planner:plan:<id>`). A record holds the plan, its saved versions and what can be redone; the change log (undo) sits beside it. Works on
// any MemoryAdapter (IndexedDB in the browser and the desktop webview, in memory in tests). Pure: no node:* and no DOM imports.
import { createMemoryAdapterTextStore, writeInTurn } from '@buildaharness/runtime'
import type { MemoryAdapter, TextStore } from '@buildaharness/runtime'
import { readWorkplan } from './model.js'
import type { Workplan } from './model.js'

/** A saved version: named by the person, or taken by itself before a restore replaced the plan. */
export interface WorkplanSnapshot {
  kind: 'named' | 'before_restore'
  label?: string
  at: string
  plan: Workplan
}

export interface PlanBundle {
  plan: Workplan
  snapshots: WorkplanSnapshot[]
  /** Change-log action ids that were undone and can be applied again, the next one last. */
  redo: string[]
}

export interface PlanRef {
  id: string
  title: string
}

export type PlanStore = TextStore<PlanBundle, PlanRef>

/** A damaged plan is refused with the reason. A saved version is read again when it is restored. */
function readBundle(raw: PlanBundle): { ok: true; bundle: PlanBundle } | { ok: false; reason: string } {
  const plan = readWorkplan(raw.plan)
  if (!plan.ok) return { ok: false, reason: plan.reason }
  if (!Array.isArray(raw.snapshots) || !Array.isArray(raw.redo)) return { ok: false, reason: 'its versions or redo list are missing' }
  return { ok: true, bundle: { plan: plan.value, snapshots: raw.snapshots, redo: raw.redo } }
}

const stores = new WeakMap<MemoryAdapter, PlanStore>()

/** One store object per adapter, so writes queued on it wait for each other however many services use it. */
export function planStoreFor(memory: MemoryAdapter): PlanStore {
  const known = stores.get(memory)
  if (known) return known
  const base = createMemoryAdapterTextStore<PlanBundle, PlanRef, PlanBundle>({
    memory,
    namespace: 'planner',
    recordWord: 'plan',
    serialize: (bundle) => structuredClone(bundle),
    read: readBundle,
    refOf: (id, bundle) => ({ id, title: bundle.plan.title }),
    unreadable: (id, reason) => `Plan ${id} could not be read: ${reason}`,
  })
  // Every save and removal rewrites the one index, so two plans must not do it at once.
  const store: PlanStore = {
    ...base,
    save: (id, bundle) => writeInTurn(memory, 'index', () => base.save(id, bundle)),
    remove: (id) => writeInTurn(memory, 'index', () => base.remove(id)),
  }
  stores.set(memory, store)
  return store
}
