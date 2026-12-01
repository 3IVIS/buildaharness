// Test setup shared by the test files: an app over an in-memory folder and a scripted model.
import { fakeFs, scriptedModel, type FakeFs, type ScriptedCall, type ScriptedReply } from '@buildaharness/runtime/testkit'
import { createMemorySettingsStore, type AppEvent, AppJob, AppOutcome, Decision } from '@buildaharness/runtime'
import { createApp, type App } from '../src/app.js'
import type { Config } from '../src/settings.js'

export const ROOT = '/docs'
export const DATA = '/data'

export interface Verdicts {
  /** The model's opinion of a document, by its path. Default: needs action when the text says "pay". */
  [id: string]: { needsAction: boolean; reason?: string; due?: string } | undefined
}

/** The ids of the documents a request shows, as the model sees them (escaped). */
export const shownIds = (call: ScriptedCall): string[] => [...call.user.matchAll(/^Document: (.*)$/gm)].map((m) => m[1]!)

/** An answer in the shape the prompt asks for. */
export const answer = (...entries: object[]): ScriptedReply => ({ json: { judged: entries } })

/** A model that answers every request with an entry for each document it was shown. */
export function judgesEverything(verdict: (id: string) => boolean = () => true, onCall?: (call: ScriptedCall) => Promise<void> | void) {
  return async (call: ScriptedCall): Promise<ScriptedReply> => {
    await onCall?.(call)
    return answer(...shownIds(call).map((id) => ({ documentId: id, needsAction: verdict(id), reason: `because of ${id}` })))
  }
}

export interface Setup {
  fs: FakeFs
  model: ReturnType<typeof scriptedModel>
  app: App
  config: Config
  /** Starts an action and waits for it. */
  run(action: string, input?: unknown): Promise<Ran>
  /** Answers a decision as the screen would. */
  resolve(decision: Decision, choice: 'approve' | 'decline', items?: string[]): Promise<Ran>
  /** The files of the folder, relative to it. */
  files(): Record<string, string>
}

export interface Ran {
  outcome: AppOutcome<unknown>
  events: AppEvent[]
  decisions: Decision[]
  /** The result of a job that finished, or a throw. */
  result: any
  job: AppJob<unknown>
}

export function setup(opts: { files?: Record<string, string>; model?: Parameters<typeof scriptedModel>[0]; config?: Partial<Config> } = {}): Setup {
  const fs = fakeFs()
  // writeTextFile does its work before its first await, so this is done when it returns, and the folders exist
  for (const [path, text] of Object.entries(opts.files ?? {})) void fs.writeTextFile(`${ROOT}/${path}`, text)
  void fs.writeTextFile(`${ROOT}/.keep`, '') // the folder exists even when it holds no document
  const model = scriptedModel(opts.model ?? judgesEverything())
  const config: Config = { folder: ROOT, backend: 'anthropic', capUsd: 1, ...opts.config }
  const app = createApp(config, { fs, dataDir: DATA, settings: createMemorySettingsStore(), client: model })

  async function wait(job: AppJob<unknown>): Promise<Ran> {
    const events: AppEvent[] = []
    const decisions: Decision[] = []
    job.subscribe((e) => {
      events.push(e)
      if (e.kind === 'decision') decisions.push(e.request)
    })
    const outcome = await job.done
    return {
      outcome,
      events,
      decisions,
      job,
      get result() {
        if (outcome.status !== 'done') throw new Error(`the job did not finish: ${JSON.stringify(outcome)}`)
        return outcome.result
      },
    }
  }
  return {
    fs,
    model,
    app,
    config,
    run: (action, input) => wait(app.session.start(action, input)),
    resolve: (d, choice, items) => wait(app.session.resolve(d.id, { choice, fingerprint: d.fingerprint, ...(items ? { items } : {}) })),
    files: () => Object.fromEntries([...fs.files].filter(([p]) => p.startsWith(`${ROOT}/`) && !p.endsWith('/.keep')).map(([p, t]) => [p.slice(ROOT.length + 1), t])),
  }
}
