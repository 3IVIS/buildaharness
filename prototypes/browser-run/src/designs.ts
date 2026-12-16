// The two generated apps as the page sees them: their unmodified `createApp` and settings, their cases, and a case target
// (the same adapter the generated test/cases.test.ts uses, without node:fs) so every case runs in the tab.
import { createMemorySettingsStore, type AppEvent, type Decision, type FsBackend, type ILLMClient, type SettingsStore } from '@buildaharness/runtime'
import { assertCase, outcomesOf, parseCase, runCase, type AppCase, type CaseEnv, type CaseTarget, type ScriptedRule } from '@buildaharness/runtime/testkit'
import { createApp as createDocTriage } from '../generated/doc-triage/src/app'
import { settings as docTriageSettings } from '../generated/doc-triage/src/settings'
import { IDENTITY as DOC_ID } from '../generated/doc-triage/src/identity'
import * as docRender from '../generated/doc-triage/src/render'
import { createApp as createNoteCheck } from '../generated/note-check/src/app'
import { settings as noteCheckSettings } from '../generated/note-check/src/settings'
import { IDENTITY as NOTE_ID } from '../generated/note-check/src/identity'
import * as noteRender from '../generated/note-check/src/render'

type AnyApp = ReturnType<typeof createDocTriage> | ReturnType<typeof createNoteCheck>

export interface BrowserPlatform {
  fs: FsBackend
  dataDir: string
  settings: SettingsStore
  client?: ILLMClient
}

export interface Design {
  id: string
  name: string
  actions: string[]
  /** The setting keys this design calls its folder, provider, key and cap. */
  keys: { folder: string; provider: string; apiKey: string; cap: string }
  cases: { name: string; data: AppCase }[]
  create(values: Record<string, unknown>, platform: BrowserPlatform): AnyApp
  /** The result of an action as lines of text, with the generated render functions. */
  lines(action: string, result: unknown): string[]
  target(env: CaseEnv): CaseTarget
}

const DATA = '/data'
export const DOCS = '/docs'

const caseFiles = import.meta.glob('../generated/*/cases/*.json', { eager: true, import: 'default' }) as Record<string, unknown>
const casesOf = (id: string) =>
  Object.entries(caseFiles)
    .filter(([path]) => path.includes(`/${id}/cases/`))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, data]) => ({ name: path.split('/').pop()!.replace(/\.json$/, ''), data: parseCase(data) }))

/** The kept records, read back from the data folder the way the generated tests do. */
async function records(fs: FsBackend, prefix: string): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {}
  for (const name of await fs.readDir(`${DATA}/data`)) {
    const entry = JSON.parse((await fs.readTextFile(`${DATA}/data/${name}`)) ?? 'null') as { key?: string; value?: { record?: unknown } } | null
    if (entry?.key?.startsWith(prefix)) out[entry.key.slice(prefix.length)] = entry.value?.record
  }
  return out
}

const decisionResult = (r: { declined?: boolean; moved?: string[]; failed?: { id: string; reason: string }[]; restored?: string[]; conflicts?: { id: string; reason: string }[] }, stage: string) => {
  if (r.declined) return { [stage]: 'declined' }
  return {
    ...Object.fromEntries((r.moved ?? []).map((id) => [id, 'moved'])),
    ...Object.fromEntries((r.restored ?? []).map((id) => [id, 'restored'])),
    ...Object.fromEntries([...(r.failed ?? []), ...(r.conflicts ?? [])].map((f) => [f.id, f.reason])),
  }
}

function docTriageTarget(env: CaseEnv): CaseTarget {
  const { config } = docTriageSettings.resolve({ folder: env.root })
  const app = createDocTriage(config, { fs: env.fs, dataDir: DATA, settings: createMemorySettingsStore(), client: env.model })
  let pending: Decision | undefined
  let decided = ''
  const finish = (job: ReturnType<typeof app.session.start>) => {
    job.subscribe((e: AppEvent) => {
      if (e.kind === 'decision') pending = e.request
    })
    return job.done
  }
  return {
    async run(action, input) {
      const outcome = await finish(app.session.start(action, input))
      if (outcome.status !== 'done') throw new Error(`${action} did not finish: ${JSON.stringify(outcome)}`)
      if (action === 'move' || action === 'undo') decided = action
      if (action !== 'review') return {}
      const r = outcome.result as any
      return outcomesOf({
        written: r.written.map((v: any) => ({ id: v['documentId'], record: v })),
        alreadyDone: r.alreadyDone,
        skipped: [...r.notJudged, ...r.skippedPaths.map((p: { path: string; reason: string }) => ({ id: p.path, reason: p.reason }))],
        unanswered: r.unanswered,
        failed: r.failed,
        notAsked: r.notAsked,
      })
    },
    async decide(choice) {
      if (!pending) throw new Error('nothing is waiting for a decision')
      const d = pending
      pending = undefined
      const outcome = await finish(app.session.resolve(d.id, { choice: choice as 'approve' | 'decline', fingerprint: d.fingerprint }))
      if (outcome.status === 'failed') return { [decided]: outcome.retryable ? 'refused:changed' : 'refused' }
      if (outcome.status !== 'done') return { [decided]: 'stopped' }
      return decisionResult(outcome.result as any, decided)
    },
    records: () => records(env.fs, 'judged:'),
  }
}

function noteCheckTarget(env: CaseEnv): CaseTarget {
  const { config } = noteCheckSettings.resolve({ notesFolder: env.root })
  const app = createNoteCheck(config, { fs: env.fs, dataDir: DATA, settings: createMemorySettingsStore(), client: env.model })
  return {
    async run(action, input) {
      const outcome = await app.session.start(action, input).done
      if (outcome.status !== 'done') throw new Error(`${action} did not finish: ${JSON.stringify(outcome)}`)
      if (action !== 'check') return {}
      const r = outcome.result as any
      return outcomesOf({
        written: r.kept.map((v: any) => ({ id: v['noteId'], record: v })),
        alreadyDone: r.unchanged,
        skipped: r.leftOut.map((p: { path: string; reason: string }) => ({ id: p.path, reason: p.reason })),
        unanswered: r.unanswered,
        failed: r.failed,
        notAsked: r.notAsked,
      })
    },
    records: () => records(env.fs, 'verdicts:'),
  }
}

export const DESIGNS: Design[] = [
  {
    id: DOC_ID.id,
    name: `${DOC_ID.name} (doc-triage-reference: review, list, move with approval, undo)`,
    actions: ['review', 'list', 'move', 'undo'],
    keys: { folder: 'folder', provider: 'backend', apiKey: 'apiKey', cap: 'capUsd' },
    cases: casesOf('doc-triage'),
    create: (values, platform) => createDocTriage(docTriageSettings.resolve(values as never).config, platform),
    lines: (action, result) =>
      ({ review: docRender.reviewLines, list: docRender.listLines, move: docRender.moveLines, undo: docRender.undoLines } as Record<string, (r: any) => string[]>)[action]?.(result) ?? [],
    target: docTriageTarget,
  },
  {
    id: NOTE_ID.id,
    name: `${NOTE_ID.name} (examples/notes: check, notes)`,
    actions: ['check', 'notes'],
    keys: { folder: 'notesFolder', provider: 'provider', apiKey: 'apiKey', cap: 'budgetUsd' },
    cases: casesOf('note-check'),
    create: (values, platform) => createNoteCheck(noteCheckSettings.resolve(values as never).config, platform),
    lines: (action, result) => ({ check: noteRender.checkLines, notes: noteRender.notesLines } as Record<string, (r: any) => string[]>)[action]?.(result) ?? [],
    target: noteCheckTarget,
  },
]

/** The case's scripted model replies, each with the usage a real call would report, so the spending total moves in the demo. */
export function withUsage(rules: AppCase['model']): ScriptedRule[] {
  const usage = { inputTokens: 1200, outputTokens: 300, costUsd: 0.0021 }
  const add = (reply: any): any => (typeof reply === 'string' ? { content: reply, usage } : { ...reply, usage: reply.usage ?? usage })
  return (rules ?? []).map((rule: any) => ({
    ...rule,
    ...(rule.reply !== undefined ? { reply: add(rule.reply) } : {}),
    ...(rule.replies ? { replies: rule.replies.map((e: any) => (e && typeof e === 'object' && 'when' in e && 'reply' in e ? { ...e, reply: add(e.reply) } : add(e))) } : {}),
  }))
}

/** Every case of a design, run in this tab on the page's own FsBackend implementation (a fresh in-memory one per case). */
export async function runAllCases(design: Design): Promise<{ name: string; ok: boolean; detail: string }[]> {
  const out: { name: string; ok: boolean; detail: string }[] = []
  for (const { name, data } of design.cases) {
    try {
      const observed = await runCase(data, design.target)
      assertCase(data, observed)
      if (observed.unmatched?.length) throw new Error(`${observed.unmatched.length} model call(s) no rule answered`)
      out.push({ name, ok: true, detail: '' })
    } catch (e) {
      out.push({ name, ok: false, detail: e instanceof Error ? e.message : String(e) })
    }
  }
  return out
}
