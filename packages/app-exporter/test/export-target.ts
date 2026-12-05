// The export of a design, run in this process as a behaviour case drives it: the lowered flows executed by the buildaharness runtime
// over the very steps the export carries, with the scripted model and the in-memory folder of the case. The flows are what the
// compilers compile, so this checks the lowering and the steps; the frameworks themselves run in the repository's export tests.
import { createExecutionContext, FlowRuntime } from '@buildaharness/runtime'
import { outcomesOf, type CaseEnv, type CaseTarget } from '@buildaharness/runtime/testkit'
import { createNodeHost, createRegistry } from '@buildaharness/nodes'
import { createExportApp, createSteps, stepIds, type StepsDesign } from '../src/lib/steps-lib.js'
import type { ExportResult } from '../src/export.js'

export const DATA = '/data'

export interface Target extends CaseTarget {
  /** Run any flow of the export by name and give its final state. */
  flow(name: string, input?: Record<string, unknown>): Promise<Record<string, any>>
}

type Outcomes = Parameters<typeof outcomesOf>[0]

/** What became of each item, read from the final state of the action that judges: where the design put each result. */
export type OutcomeReader = (state: Record<string, any>) => Outcomes

/** The document app's design: `written` and the rest under their own names, and what the listing left out as `skippedPaths`. */
export const readDocTriage: OutcomeReader = (s) => ({
  written: s.written,
  alreadyDone: s.alreadyDone,
  skipped: [...s.notJudged, ...s.skippedPaths.map((p: { path: string; reason: string }) => ({ id: p.path, reason: p.reason }))],
  unanswered: s.unanswered,
  failed: s.failed,
  notAsked: s.notAsked,
})

export function exportTarget(result: ExportResult, steps: StepsDesign, env: CaseEnv, options: { approve?: boolean; judging?: string; outcomes?: OutcomeReader } = {}): Target {
  const judging = options.judging ?? 'review'
  const readOutcomes = options.outcomes ?? readDocTriage
  const specs = new Map(result.files.filter((f) => f.path.startsWith('flows/')).map((f) => [f.path.slice('flows/'.length).replace(/\.flow\.json$/, ''), JSON.parse(f.content)]))
  const fsEnv: Record<string, string> = {}
  for (const p of Object.values(steps.ports)) fsEnv[p.rootEnv] = env.root
  const app = createExportApp(steps, { fs: env.fs, env: fsEnv, dataDir: DATA })
  const registry = createRegistry(createSteps(steps))
  const nodes = createNodeHost(registry, { ports: { model: env.model, app }, approve: async () => options.approve !== false })
  let pending: { apply: string; id: string; fingerprint: string } | undefined

  async function flow(name: string, input: Record<string, unknown> = {}): Promise<Record<string, any>> {
    const spec = specs.get(name)
    if (!spec) throw new Error(`the export has no flow "${name}"`)
    const run = await new FlowRuntime().execute(spec, input, createExecutionContext({ llmClient: env.model, nodes: nodes as never }))
    return run.toJSON()
  }

  return {
    flow,
    async run(action, input) {
      const base = action.replace(/-/g, '_')
      if (specs.has(base)) {
        const s = await flow(base, (input ?? {}) as Record<string, unknown>)
        return action === judging ? outcomesOf(readOutcomes(s)) : {}
      }
      const s = await flow(`plan_${base}`, (input ?? {}) as Record<string, unknown>)
      pending = s.plan_staged ? { apply: `apply_${base}`, id: s.plan_pending_id, fingerprint: s.plan_fingerprint } : undefined
      return {}
    },
    async decide(choice) {
      if (!pending) throw new Error('nothing is waiting for a decision')
      const { apply, id, fingerprint } = pending
      pending = undefined
      if (choice !== 'approve') {
        await app.approvals().reject(id)
        return { move: 'declined' }
      }
      const s = await flow(apply, { pendingId: id, fingerprint })
      if (s.status === 'refused') return { move: s.reason === 'changed' ? 'refused:changed' : 'refused' }
      if (s.status !== 'applied') return { move: 'stopped' }
      const r = s.result as { moved?: string[]; failed?: { id: string; reason: string }[]; restored?: string[]; conflicts?: { id: string; reason: string }[] }
      return {
        ...Object.fromEntries((r.moved ?? []).map((x) => [x, 'moved'])),
        ...Object.fromEntries((r.restored ?? []).map((x) => [x, 'restored'])),
        ...Object.fromEntries([...(r.failed ?? []), ...(r.conflicts ?? [])].map((f) => [f.id, f.reason])),
      }
    },
    async records() {
      const out: Record<string, unknown> = {}
      for (const name of await env.fs.readDir(`${DATA}/data`)) {
        const entry = JSON.parse((await env.fs.readTextFile(`${DATA}/data/${name}`)) ?? 'null') as { key?: string; value?: { record?: unknown } } | null
        for (const judgement of Object.values(steps.judgements)) {
          if (entry?.key?.startsWith(`${judgement.records}:`)) out[entry.key.slice(judgement.records.length + 1)] = entry.value?.record
        }
      }
      return out
    },
  }
}

export { stepIds }
