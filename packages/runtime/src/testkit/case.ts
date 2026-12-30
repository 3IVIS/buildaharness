// A behaviour case: a fixture folder, actions, a scripted model and what should be observed. It is data (a JSON file), so
// the same case can be run against an app in process and, by another runner, against its framework exports. Error wording
// is never part of an observation.
import { z } from 'zod'
import type { FsBackend } from '../memory/fs-backend'
import { canonicalJson } from '../parts/canonical'
import type { JudgeResult } from '../parts/judge-batch'
import { createMemoryMailbox } from '../mail/memory-mail'
import type { Account, Folder, Message } from '../mail/model'
import type { EmailProvider } from '../mail/provider'
import { fakeFs } from './fs'
import { observeCall, scriptedModel, type ObservedCall, type ScriptedModel, type ScriptedRule } from './scripted-model'

const text = z.union([z.string(), z.array(z.string())])
const reply = z.union([
  z.string(),
  z
    .object({
      content: z.string().optional(),
      json: z.unknown().optional(),
      toolCalls: z.array(z.object({ id: z.string(), name: z.string(), input: z.record(z.string(), z.unknown()) }).strict()).optional(),
      fail: z.string().optional(),
      usage: z.object({ inputTokens: z.number(), outputTokens: z.number(), costUsd: z.number().optional() }).strict().optional(),
    })
    .strict(),
])
const replyEntry = z.union([reply, z.object({ when: z.object({ system: text.optional(), user: text.optional() }).strict(), reply }).strict()])
const rule = z
  .object({
    when: z.object({ system: text.optional(), user: text.optional(), tool: z.string().optional(), afterTool: z.boolean().optional() }).strict().optional(),
    reply: reply.optional(),
    replies: z.array(replyEntry).optional(),
  })
  .strict()
  .refine((r) => (r.reply === undefined) !== (r.replies === undefined), 'a rule needs either reply or replies')

/** A path inside the fixture folder, written with '/'. */
const path = z
  .string()
  .refine((p) => p !== '' && !p.includes('\\') && p.split('/').every((s) => s !== '' && s !== '.' && s !== '..'), 'not a plain relative path')
const files = z.record(path, z.string())

const step = z.union([
  /** Ask for an action. */
  z.object({ run: z.string(), input: z.unknown().optional(), fails: z.boolean().optional() }).strict(),
  /** Answer the pending decision. */
  z.object({ decide: z.string() }).strict(),
  /** Change the folder behind the app's back. */
  z.object({ write: files.optional(), remove: z.array(path).optional() }).strict(),
])

/** A small mailbox for a case: folders by name (the first is the inbox) and messages written shortly. */
const mailboxData = z
  .object({
    address: z.string().optional(),
    folders: z.array(z.string().min(1)).min(1),
    messages: z.array(
      z
        .object({
          id: z.string().min(1),
          from: z.string().min(1),
          subject: z.string(),
          body: z.string(),
          folder: z.string().optional(),
          date: z.string().optional(),
          thread: z.string().optional(),
        })
        .strict(),
    ),
  })
  .strict()
export type CaseMailbox = z.infer<typeof mailboxData>

const expected = z
  .object({
    calls: z.array(z.object({ system: z.string().optional(), user: z.string().optional(), temperature: z.number().optional(), maxTokens: z.number().optional() }).strict()).optional(),
    records: z.record(z.string(), z.unknown()).optional(),
    outcomes: z.array(z.record(z.string(), z.string())).optional(),
    files: files.optional(),
    /** Texts that no model request may contain (the privacy gate: excluded mail never reaches a model). */
    notInCalls: z.array(z.string().min(1)).optional(),
    /** Texts the model was given as tool results: each must be inside one tool result of some request (what a tool returned, wrapped and flagged as the loop passed it on). */
    toolResults: z.array(z.string().min(1)).optional(),
    /** The state of the app's texts afterwards, by key (see `CaseTarget.texts`). Only the keys named here are compared. */
    texts: z.record(z.string(), z.string()).optional(),
  })
  .strict()

/** What a case puts in place before its steps (`seed`): texts with fixed ids, each with the claims it cites and, when the design's `texts.seed_versions` is on, the number of saved versions it already has (`versions`, default none). */
const seed = z
  .object({
    texts: z
      .array(z.object({ id: z.string().min(1), title: z.string(), markdown: z.string(), claims: z.array(z.object({ text: z.string(), passage: z.string() }).strict()).optional(), versions: z.number().int().min(0).optional() }).strict())
      .optional(),
  })
  .strict()
export type CaseSeed = z.infer<typeof seed>

const appCase = z
  .object({ case_version: z.literal('0.1'), name: z.string(), files: files.optional(), mailbox: mailboxData.optional(), config: z.record(z.string(), z.unknown()).optional(), seed: seed.optional(), model: z.array(rule).default([]), steps: z.array(step), expect: expected })
  .strict()

export type CaseStep = { run: string; input?: unknown; fails?: boolean } | { decide: string } | { write?: Record<string, string>; remove?: string[] }

/** Everything observed in one run of a case. */
export interface Observed {
  /** Model requests in the order they were made. */
  calls: ObservedCall[]
  /** The records the app keeps, by id. */
  records: Record<string, unknown>
  /** For each `run` and `decide` step, what became of each item: id to 'written', 'skipped:<reason>', ... */
  outcomes: Record<string, string>[]
  /** Every file in the folder afterwards, by path relative to it. */
  files: Record<string, string>
  /** The tool results the model was given (the `tool` messages of its requests), each once, in the order first seen. */
  toolResults?: string[]
  /** The app's texts afterwards, by key (`CaseTarget.texts`). */
  texts?: Record<string, string>
}

/** What a case asserts. A part left out is not compared; in `calls` a field left out is not compared. */
export interface Expected {
  calls?: Partial<ObservedCall>[]
  records?: Record<string, unknown>
  outcomes?: Record<string, string>[]
  files?: Record<string, string>
  notInCalls?: string[]
  /** Texts each of which must be inside a tool result the model was given. */
  toolResults?: string[]
  /** Keys of the app's texts, each compared with its value; keys not named here are not compared. */
  texts?: Record<string, string>
}

export interface AppCase {
  case_version: '0.1'
  name: string
  files?: Record<string, string>
  /** A mailbox for an app that reads mail. */
  mailbox?: CaseMailbox
  /** Settings the app starts with, by key. */
  config?: Record<string, unknown>
  /** Put in place before the steps: texts with fixed ids (the target creates them). */
  seed?: CaseSeed
  model: ScriptedRule[]
  steps: CaseStep[]
  expect: Expected
}

/** Reads a case file's content. Throws, naming the place, on anything unknown: a misspelt key would otherwise assert nothing. */
export function parseCase(data: unknown): AppCase {
  const parsed = appCase.safeParse(typeof data === 'string' ? JSON.parse(data) : data)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!
    throw new Error(`case: ${issue.path.join('.') || '(top)'}: ${issue.message}`)
  }
  return parsed.data as AppCase
}

export interface CaseEnv {
  /** Holds the fixture files under `root`. */
  fs: FsBackend
  root: string
  model: ScriptedModel
  /** The case's mailbox, as a provider (an in-memory one); absent when the case has none. */
  mailbox?: EmailProvider
  config?: Record<string, unknown>
  seed?: CaseSeed
}

/** The app under test, as the case drives it. The test writes this; nothing here depends on an app interface. */
export interface CaseTarget {
  /** Runs an action and returns what became of each item (see outcomesOf), if it works on items. */
  run(action: string, input: unknown): Promise<Record<string, string> | void>
  decide?(choice: string): Promise<Record<string, string> | void>
  records?(): Promise<Record<string, unknown>>
  /**
   * The app's texts as strings by key: `<id>` the text itself, `<id>#versions` how many versions are saved, `<id>#suggestions` and
   * `<id>#comments` the states in order, joined with a comma, `<id>#claims` how many. A case's `expect.texts` names the keys it checks.
   */
  texts?(): Promise<Record<string, string>>
}

export interface CaseRun extends Observed {
  /** Calls no rule answered. */
  unmatched: ObservedCall[]
}

export interface RunCaseOptions {
  /** Answers the app's model calls instead of the case's own script: a live model (`liveModel`), to see what the app does with real answers. */
  model?: ScriptedModel
  /** Default: an in-memory fs. To use a real, empty folder give its backend (with `stat`) and path. */
  fs?: FsBackend
  root?: string
}

async function readFolder(fs: FsBackend, root: string, prefix = '', out: Record<string, string> = {}): Promise<Record<string, string>> {
  const dir = prefix ? `${root}/${prefix}` : root
  for (const name of (await fs.readDir(dir)).sort()) {
    const relative = prefix ? `${prefix}/${name}` : name
    if ((await fs.stat!(`${root}/${relative}`))?.isDirectory) await readFolder(fs, root, relative, out)
    else {
      const content = await fs.readTextFile(`${root}/${relative}`)
      if (content !== undefined) out[relative] = content
    }
  }
  return out
}

async function writeAll(fs: FsBackend, root: string, entries: Record<string, string>): Promise<void> {
  for (const [file, content] of Object.entries(entries)) {
    const full = `${root}/${file}`
    await fs.mkdir(full.slice(0, full.lastIndexOf('/')))
    await fs.writeTextFile(full, content)
  }
}

const slug = (name: string): string => name.trim().toLowerCase()

/** The in-memory mailbox a case describes. Folder ids are the names in lower case; the first folder is the inbox. */
export function mailboxOfCase(data: CaseMailbox): EmailProvider {
  const address = data.address ?? 'me@example.test'
  const folders: Folder[] = data.folders.map((name, i) => ({ id: slug(name), accountId: 'case', providerId: slug(name), name, kind: i === 0 ? 'inbox' : 'custom', unreadCount: 0 }))
  const messages: Message[] = data.messages.map((m, i) => ({
    id: m.id,
    accountId: 'case',
    threadId: m.thread ?? `t-${m.id}`,
    providerId: m.id,
    folderIds: [slug(m.folder ?? data.folders[0]!)],
    from: { address: m.from },
    to: [{ address }],
    cc: [],
    subject: m.subject,
    date: m.date ?? new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
    headers: {},
    textBody: m.body,
    attachments: [],
    flags: { read: false, starred: false, draft: false },
  }))
  return createMemoryMailbox({
    account: { id: 'case', provider: 'fake', address, displayName: 'Case', aieliaMayRead: true, excludedFolders: [], excludedSenders: [] } satisfies Account,
    folders,
    messages,
  })
}

/** Runs a case's steps against the app `setup` builds, and returns what was observed. An action that throws, throws here. */
export async function runCase(c: AppCase, setup: (env: CaseEnv) => CaseTarget | Promise<CaseTarget>, options: RunCaseOptions = {}): Promise<CaseRun> {
  const fs = options.fs ?? fakeFs()
  if (!fs.stat) throw new Error('case: the fs backend needs stat')
  const root = options.root ?? '/case'
  await fs.mkdir(root)
  await writeAll(fs, root, c.files ?? {})
  const model = options.model ?? scriptedModel(c.model)
  const target = await setup({ fs, root, model, ...(c.mailbox ? { mailbox: mailboxOfCase(c.mailbox) } : {}), ...(c.config ? { config: c.config } : {}), ...(c.seed ? { seed: c.seed } : {}) })
  const outcomes: Record<string, string>[] = []
  for (const s of c.steps) {
    if ('run' in s && s.fails) {
      // a step that must fail: the action ends failed or throws, and nothing else is observed of it
      let failed = false
      try {
        await target.run(s.run, s.input)
      } catch {
        failed = true
      }
      if (!failed) throw new Error(`case: the step "${s.run}" was expected to fail and did not`)
      outcomes.push({ failed: 'true' })
    } else if ('run' in s) outcomes.push((await target.run(s.run, s.input)) ?? {})
    else if ('decide' in s) {
      if (!target.decide) throw new Error('case: it has a decide step, but the target cannot decide')
      outcomes.push((await target.decide(s.decide)) ?? {})
    } else {
      await writeAll(fs, root, s.write ?? {})
      for (const file of s.remove ?? []) await fs.removeFile(`${root}/${file}`)
    }
  }
  return {
    calls: model.calls.map(observeCall),
    unmatched: model.unmatched.map(observeCall),
    records: (await target.records?.()) ?? {},
    ...(target.texts ? { texts: await target.texts() } : {}),
    outcomes,
    files: await readFolder(fs, root),
    toolResults: [...new Set(model.calls.flatMap((c) => c.messages.filter((m) => m.role === 'tool').map((m) => m.content)))],
  }
}

/** Equal as JSON: key order and keys holding undefined do not count. */
const same = (a: unknown, b: unknown): boolean => canonicalJson(a) === canonicalJson(b)
const show = (value: unknown): string => {
  const out = JSON.stringify(value) ?? 'nothing'
  return out.length > 200 ? `${out.slice(0, 200)}…` : out
}

function compareMap(where: string, want: Record<string, unknown>, got: Record<string, unknown>, out: string[]): void {
  for (const key of [...new Set([...Object.keys(want), ...Object.keys(got)])].sort()) {
    if (!(key in got)) out.push(`${where}[${key}]: missing, expected ${show(want[key])}`)
    else if (!(key in want)) out.push(`${where}[${key}]: not expected, got ${show(got[key])}`)
    else if (!same(want[key], got[key])) out.push(`${where}[${key}]: expected ${show(want[key])}, got ${show(got[key])}`)
  }
}

/** The differences, one line each; none means the observation fits. Also compares two observations (app against export). */
export function checkCase(expect: Expected, observed: Observed & { unmatched?: ObservedCall[] }): string[] {
  const out: string[] = []
  for (const call of observed.unmatched ?? []) out.push(`a call no rule answered: system ${show(call.system)}, user ${show(call.user)}`)
  if (expect.calls) {
    if (expect.calls.length !== observed.calls.length) out.push(`calls: expected ${expect.calls.length}, got ${observed.calls.length}`)
    expect.calls.forEach((want, i) => {
      const got = observed.calls[i]
      if (!got) return
      for (const key of ['system', 'user', 'temperature', 'maxTokens'] as const) {
        if (want[key] !== undefined && want[key] !== got[key]) out.push(`calls[${i}].${key}: expected ${show(want[key])}, got ${show(got[key])}`)
      }
    })
  }
  if (expect.records) compareMap('records', expect.records, observed.records, out)
  if (expect.outcomes) {
    if (expect.outcomes.length !== observed.outcomes.length) out.push(`outcomes: expected ${expect.outcomes.length} steps, got ${observed.outcomes.length}`)
    expect.outcomes.forEach((want, i) => {
      const got = observed.outcomes[i]
      if (got) compareMap(`outcomes[${i}]`, want, got, out)
    })
  }
  if (expect.files) compareMap('files', expect.files, observed.files, out)
  for (const [key, want] of Object.entries(expect.texts ?? {})) {
    const got = observed.texts?.[key]
    if (got === undefined) out.push(`texts[${key}]: missing, expected ${show(want)}`)
    else if (got !== want) out.push(`texts[${key}]: expected ${show(want)}, got ${show(got)}`)
  }
  for (const text of expect.toolResults ?? []) {
    if (!(observed.toolResults ?? []).some((r) => r.includes(text))) out.push(`toolResults: no tool result the model was given holds ${show(text)}`)
  }
  for (const text of expect.notInCalls ?? []) {
    observed.calls.forEach((call, i) => {
      if (`${call.system}\n${call.user}`.includes(text)) out.push(`calls[${i}]: a model request holds ${show(text)}, which no model may read`)
    })
  }
  return out
}

/** Throws with every difference. Works under any test runner. */
export function assertCase(c: AppCase, observed: CaseRun): void {
  const differences = checkCase(c.expect, observed)
  if (differences.length) throw new Error(`case "${c.name}":\n${differences.join('\n')}`)
}

/** A batch judgement's result as the outcome per item. A skip keeps its reason, which the app words. */
export function outcomesOf(result: Pick<JudgeResult<unknown>, 'written' | 'alreadyDone' | 'skipped' | 'unanswered' | 'failed' | 'notAsked'>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const { id } of result.written) out[id] = 'written'
  for (const id of result.alreadyDone) out[id] = 'alreadyDone'
  for (const { id, reason } of result.skipped) out[id] = `skipped:${reason}`
  for (const state of ['unanswered', 'failed', 'notAsked'] as const) for (const id of result[state]) out[id] = state
  return out
}
