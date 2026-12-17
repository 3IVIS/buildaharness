// `bah measure`: how a project's cases go with a real model, over repeated runs. The cases hold scripted answers; here the model's answers
// are real, so what the app does varies. For each case, the decisions (every true/false value in the records the app keeps) are
// compared with the ones the case recorded, and with each other across runs. Small numbers of runs say little, so each rate comes with an
// interval, and what is not measured is said. The cases' expectations about wording (free text) are not compared: only true/false
// decisions, and what became of each item.
import { pathToFileURL } from 'node:url'
import { generateProject } from '@buildaharness/app-generator'
import type { Project } from '@buildaharness/project'
import { liveModel } from '@buildaharness/runtime/testkit'
import type { ILLMClient } from '@buildaharness/runtime'
import { withBundle } from './bundle.js'

type Observation = { name: string; ok: true; observed: { records: Record<string, unknown>; outcomes: Record<string, string>[] } } | { name: string; ok: false; problem: string }

/** Every true/false value in a record tree, by path. */
export function decisionsOf(value: unknown, path = ''): Record<string, boolean> {
  if (typeof value === 'boolean') return { [path]: value }
  if (Array.isArray(value)) return Object.assign({}, ...value.map((v, i) => decisionsOf(v, `${path}[${i}]`)))
  if (value && typeof value === 'object') return Object.assign({}, ...Object.entries(value).map(([k, v]) => decisionsOf(v, path ? `${path}.${k}` : k)))
  return {}
}

/** The 95% Wilson score interval for k of n, as fractions. */
export function wilson(k: number, n: number): [number, number] {
  if (n === 0) return [0, 1]
  const z = 1.96
  const p = k / n
  const d = 1 + (z * z) / n
  const centre = (p + (z * z) / (2 * n)) / d
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d
  return [Math.max(0, centre - half), Math.min(1, centre + half)]
}

export interface CaseMeasure {
  name: string
  runs: number
  /** Runs that could not complete (the model failed, or the case could not run). */
  failed: number
  /** True/false decisions the case recorded. */
  recordedDecisions: number
  /** Runs whose decisions all equal the recorded ones. */
  sameAsRecorded: number
  /** Runs whose outcomes (what became of each item) all equal the recorded ones. */
  sameOutcomes: number
  /** Runs whose decisions equal the most common set of decisions across the runs. */
  sameAsMajority: number
  modelCalls: number
  /** The first run whose outcomes differ from the recorded ones, in words. */
  outcomeExample?: string
  /** What the model's client said when it failed, if it did in any run: those runs are not counted, whatever the app made of the failure. */
  modelError?: string
}

export interface Measurement {
  cases: CaseMeasure[]
  runsPerCase: number
  costUsd: number
  stoppedEarly?: string
}

/** Wraps a client so an error it throws is remembered: an app may swallow it (a judge that fails open), and the run then looks like a change of behaviour. */
function watchErrors(client: ILLMClient): { client: ILLMClient; errors: string[] } {
  const errors: string[] = []
  const note = (e: unknown): never => {
    errors.push(e instanceof Error ? e.message : String(e))
    throw e
  }
  return {
    errors,
    client: {
      ...(client.nativeToolCalls !== undefined ? { nativeToolCalls: client.nativeToolCalls } : {}),
      callChat: async function* (m, o) {
        try {
          yield* client.callChat(m, o)
        } catch (e) {
          note(e)
        }
      },
      callChatSync: (m, o) => client.callChatSync(m, o).catch(note),
      callChatStructured: (m, t, o) => client.callChatStructured(m, t, o).catch(note),
    },
  }
}

const key = (d: Record<string, boolean>): string => JSON.stringify(Object.entries(d).sort(([a], [b]) => a.localeCompare(b)))
/** JSON with the keys of every object in order, so two values that differ only in the order of keys are equal. */
const canonical = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x))
const equal = (a: unknown, b: unknown): boolean => canonical(a) === canonical(b)
export const equalOutcomes = equal

export async function measureProject(project: Project, options: { client: ILLMClient & { totalCostUsd?: number }; runs: number; maxCostUsd?: number; only?: string[] }): Promise<Measurement> {
  const files = generateProject(project.design, { cases: project.cases, target: 'browser' })
  if (!files.some((f) => f.path === 'src/browser-cases.ts')) throw new Error("This project has no cases that can run here (a chat app's cases are not measured yet).")
  const chosen = project.cases.filter((c) => !options.only || options.only.includes(c.name))
  const cost = (): number => options.client.totalCostUsd ?? 0
  return withBundle(files, 'src/browser-cases.ts', async (bundle) => {
    const { observeCases } = (await import(pathToFileURL(bundle).href)) as { observeCases(f: unknown, o: unknown): Promise<Observation[]> }
    const out: CaseMeasure[] = []
    let stoppedEarly: string | undefined
    for (const c of chosen) {
      const recorded = (JSON.parse(c.text) as { expect?: { records?: unknown; outcomes?: unknown } }).expect ?? {}
      const recordedDecisions = decisionsOf(recorded.records)
      const decisions: Record<string, boolean>[] = []
      let failed = 0
      let sameOutcomes = 0
      let modelCalls = 0
      let outcomeExample: string | undefined
      let modelError: string | undefined
      for (let i = 0; i < options.runs; i++) {
        if (options.maxCostUsd !== undefined && cost() >= options.maxCostUsd) {
          stoppedEarly = `stopped at the cost limit ($${options.maxCostUsd})`
          break
        }
        const watched = watchErrors(options.client)
        const model = liveModel(watched.client)
        let seen: Observation | undefined
        try {
          seen = (await observeCases([c], { model }))[0]
        } catch {
          seen = undefined
        }
        modelCalls += model.calls.length
        if (watched.errors.length > 0) {
          modelError ??= watched.errors[0]
          failed++
          continue
        }
        if (!seen || !seen.ok) {
          failed++
          continue
        }
        decisions.push(decisionsOf(seen.observed.records))
        if (recorded.outcomes === undefined || equal(seen.observed.outcomes, recorded.outcomes)) sameOutcomes++
        else outcomeExample ??= `run ${i + 1} gave ${JSON.stringify(seen.observed.outcomes)}, the case recorded ${JSON.stringify(recorded.outcomes)}`
      }
      const majority = new Map<string, number>()
      for (const d of decisions) majority.set(key(d), (majority.get(key(d)) ?? 0) + 1)
      out.push({
        name: c.name,
        runs: decisions.length + failed,
        failed,
        recordedDecisions: Object.keys(recordedDecisions).length,
        sameAsRecorded: decisions.filter((d) => key(d) === key(recordedDecisions)).length,
        sameOutcomes,
        sameAsMajority: Math.max(0, ...majority.values()),
        modelCalls,
        ...(outcomeExample ? { outcomeExample } : {}),
        ...(modelError ? { modelError } : {}),
      })
      if (stoppedEarly) break
    }
    return { cases: out, runsPerCase: options.runs, costUsd: cost(), ...(stoppedEarly ? { stoppedEarly } : {}) }
  })
}

const pct = (k: number, n: number): string => {
  const [lo, hi] = wilson(k, n)
  return `${k} of ${n} (${Math.round(lo * 100)}% to ${Math.round(hi * 100)}%)`
}

export function formatMeasurement(m: Measurement): string {
  const lines: string[] = []
  for (const c of m.cases) {
    const done = c.runs - c.failed
    lines.push(`${c.name}`)
    lines.push(`  runs: ${c.runs}${c.failed ? ` (${c.failed} could not complete)` : ''}, model calls: ${c.modelCalls}`)
    if (c.modelError) lines.push(`  the model could not be used: ${c.modelError.slice(0, 200)}`)
    if (done > 0) {
      lines.push(c.recordedDecisions > 0 ? `  same decisions as the case recorded: ${pct(c.sameAsRecorded, done)}` : '  the case recorded no true/false decisions to compare')
      lines.push(`  same outcomes as the case recorded: ${pct(c.sameOutcomes, done)}`)
      if (c.outcomeExample) lines.push(`    for example, ${c.outcomeExample}`)
      lines.push(`  same decisions as the most common set across runs: ${pct(c.sameAsMajority, done)}`)
    }
  }
  lines.push('', `${m.cases.length} case${m.cases.length === 1 ? '' : 's'}, ${m.runsPerCase} run${m.runsPerCase === 1 ? '' : 's'} each, cost reported: $${m.costUsd.toFixed(4)}${m.stoppedEarly ? `; ${m.stoppedEarly}` : ''}.`)
  lines.push('Intervals are 95% and wide for few runs. Only true/false decisions and what became of each item are compared, not wording. A different case, model or day can give different rates.')
  return lines.join('\n')
}
