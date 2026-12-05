// A way to drive any app that has the document app's `createApp(config, platform)` interface, and to record what it did in a form
// two apps can be compared in: the same steps, the same files, the same decisions shown to a person.
import { createMemorySettingsStore, type AppEvent, type AppJob, type AppOutcome, type AppSession, type Decision, type ILLMClient } from '@buildaharness/runtime'
import { fakeFs, scriptedModel, type FakeFs, type ScriptedCall, type ScriptedReply } from '@buildaharness/runtime/testkit'

export const ROOT = '/docs'
export const DATA = '/data'

export type CreateApp = (config: Record<string, unknown>, platform: { fs: FakeFs; dataDir: string; settings: ReturnType<typeof createMemorySettingsStore>; client: ILLMClient }) => { session: AppSession }

export const shownIds = (call: ScriptedCall): string[] => [...call.user.matchAll(/^Document: (.*)$/gm)].map((m) => m[1]!)
export const answer = (...entries: object[]): ScriptedReply => ({ json: { judged: entries } })

/** A model that answers every request with an entry for each document it was shown. */
export function judgesEverything(verdict: (id: string) => boolean = () => true, onCall?: (call: ScriptedCall) => Promise<void> | void, usage?: { inputTokens: number; outputTokens: number }) {
  return async (call: ScriptedCall): Promise<ScriptedReply> => {
    await onCall?.(call)
    return { ...(answer(...shownIds(call).map((id) => ({ documentId: id, needsAction: verdict(id), reason: `because of ${id}` }))) as object), ...(usage ? { usage } : {}) } as ScriptedReply
  }
}

export interface Harness {
  fs: FakeFs
  model: ReturnType<typeof scriptedModel>
  session: AppSession
  /** What happened, step by step, in a form that does not depend on ids or timing. */
  log: unknown[]
  run(action: string, input?: unknown): Promise<Ran>
  resolve(decision: Decision, choice: 'approve' | 'decline', items?: string[]): Promise<Ran>
  /** The folder's files, the kept records and the model's requests so far. */
  snap(label: string): Promise<void>
  /** Starts a job and gives it back, to stop it; its outcome is logged when `finish` is called. */
  start(action: string, input?: unknown): AppJob<unknown>
  finish(label: string, job: AppJob<unknown>): Promise<Ran>
}

export interface Ran {
  outcome: AppOutcome<unknown>
  decisions: Decision[]
  result: any
}

/**
 * What a person is shown. The fingerprint of an undo holds the random id of the move it undoes, so it is compared for moves only.
 */
const shownDecision = (d: Decision) => ({
  summary: d.summary,
  details: d.details,
  items: d.items,
  warnings: d.warnings,
  choices: d.choices,
  reversible: d.reversible,
  ...(d.summary.startsWith('Undo') ? {} : { fingerprint: d.fingerprint }),
})

/**
 * Where the two apps differ on purpose, and the comparison leaves out: `skippedPaths` of the move action (the design says the action
 * returns it; the reference does not), and the wording of "nothing to move" (the reference's own sentence, the generated one built from
 * the design's `where`).
 */
function scrub(action: string, value: unknown, ids: Map<string, string>): unknown {
  if (value && typeof value === 'object' && 'actionId' in value && typeof (value as { actionId: unknown }).actionId === 'string') {
    // a random id: the same one is the same number in either run
    const id = (value as { actionId: string }).actionId
    if (!ids.has(id)) ids.set(id, `action#${ids.size + 1}`)
    value = { ...value, actionId: ids.get(id) }
  }
  if (action === 'move' && value && typeof value === 'object') {
    const { skippedPaths: _skipped, reason, ...rest } = value as Record<string, unknown>
    return { ...rest, ...(reason !== undefined ? { reason: '<wording>' } : {}) }
  }
  return value
}

export function makeHarness(createApp: CreateApp, opts: { files?: Record<string, string>; model?: Parameters<typeof scriptedModel>[0]; config?: Record<string, unknown> } = {}): Harness {
  const fs = fakeFs()
  for (const [path, text] of Object.entries(opts.files ?? {})) void fs.writeTextFile(`${ROOT}/${path}`, text)
  void fs.writeTextFile(`${ROOT}/.keep`, '')
  const model = scriptedModel(opts.model ?? judgesEverything())
  const config = { folder: ROOT, backend: 'anthropic', capUsd: 1, ...opts.config }
  const { session } = createApp(config, { fs, dataDir: DATA, settings: createMemorySettingsStore(), client: model })
  const log: unknown[] = []
  const ids = new Map<string, string>()

  async function wait(label: string, action: string, job: AppJob<unknown>): Promise<Ran> {
    const decisions: Decision[] = []
    const kinds: string[] = []
    job.subscribe((e: AppEvent) => {
      if (e.kind !== 'count' && e.kind !== 'stage') kinds.push(e.kind)
      if (e.kind === 'decision') decisions.push(e.request)
    })
    const outcome = await job.done
    log.push({
      step: label,
      status: outcome.status,
      ...(outcome.status === 'done' ? { result: scrub(action, outcome.result, ids) } : outcome.status === 'failed' ? { message: outcome.message, retryable: outcome.retryable, partial: outcome.partial } : {}),
      events: kinds,
      decisions: decisions.map(shownDecision),
    })
    return {
      outcome,
      decisions,
      get result() {
        if (outcome.status !== 'done') throw new Error(`the job did not finish: ${JSON.stringify(outcome)}`)
        return outcome.result
      },
    }
  }

  const files = (): Record<string, string> => Object.fromEntries([...fs.files].filter(([p]) => p.startsWith(`${ROOT}/`) && !p.endsWith('/.keep')).map(([p, t]) => [p.slice(ROOT.length + 1), t]))
  const records = async (): Promise<Record<string, unknown>> => {
    const out: Record<string, unknown> = {}
    for (const name of await fs.readDir(`${DATA}/data`).catch(() => [] as string[])) {
      const entry = JSON.parse((await fs.readTextFile(`${DATA}/data/${name}`)) ?? 'null') as { key?: string; value?: unknown } | null
      if (entry?.key?.startsWith('judged:')) out[entry.key] = entry.value
    }
    return out
  }
  return {
    fs,
    model,
    session,
    log,
    run: (action, input) => wait(`run ${action}`, action, session.start(action, input)),
    resolve: (d, choice, items) => wait(`resolve ${choice}`, 'resolve', session.resolve(d.id, { choice, fingerprint: d.fingerprint, ...(items ? { items } : {}) })),
    start: (action, input) => session.start(action, input),
    finish: (label, job) => wait(label, job.action, job),
    async snap(label) {
      log.push({ snapshot: label, files: files(), records: await records(), calls: model.calls.map((c) => ({ system: c.system, user: c.user, temperature: c.temperature, maxTokens: c.maxTokens })), unmatched: model.unmatched.length })
    },
  }
}

/** Runs a scenario against one app and returns what it logged. */
export async function trace(createApp: CreateApp, scenario: (h: Harness) => Promise<void>, opts: Parameters<typeof makeHarness>[1] = {}): Promise<unknown[]> {
  const h = makeHarness(createApp, opts)
  await scenario(h)
  await h.snap('end')
  return h.log
}

/** The loaded `createApp` of a generated project, from its built `dist` (what a user runs, not the sources). */
export async function loadBuilt(dir: string): Promise<CreateApp> {
  const { pathToFileURL } = await import('node:url')
  const { join } = await import('node:path')
  const mod = (await import(/* @vite-ignore */ pathToFileURL(join(dir, 'dist/app.js')).href)) as { createApp: CreateApp }
  return mod.createApp
}
