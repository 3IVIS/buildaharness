import { TurnAbortedError, callTypeByOpening, createActivityLog, createJobRunner, type CallType, type SettingsStore as KeyValueStore } from '../shared-parts.js'
import { callTypeWords } from '../call-type-words.js'
import type { ActivityLog } from '../writer/write-activity.js'
import { CALL_TYPES, CHAT_CALL } from '../writer/write-spend.js'
import type { JobRecord } from '../writer/write-activity.js'

/**
 * What a mail model call was for, so the spend badge can show where the money went (plans/aielia_email_plan.html, gap on spend).
 * The mail modules call a plain `(system, user)` function, which cannot name a type, so it is read from the opening words of the system prompt. A test runs every mail
 * prompt through `classifyMailCall` and fails if one is not recognised, so a reworded prompt cannot silently move its cost to
 * "chat". The claim check behind a reply draft uses the writer's own steps, so those types are recognised here too.
 * Imports no LLM client (the F8 source scan); `withMailSpendCap` in `../mail-spend-bridge.ts` joins this to the cap.
 */

export const MAIL_CALL_TYPES: readonly CallType[] = [
  { id: 'mail_triage', label: 'Sorting new threads', marker: 'You triage email threads for their owner' },
  { id: 'mail_summary', label: 'Summarising mail', marker: 'You summarise email for their owner' },
  { id: 'mail_intent', label: 'Reading what a message asks for', marker: 'You read a user\'s newest message to their mail assistant' },
  { id: 'mail_voice', label: 'Learning how you write', marker: 'You describe how an email writer writes' },
  { id: 'mail_draft', label: 'Drafting a reply', marker: 'You write an email reply for its owner' },
  { id: 'mail_rule_propose', label: 'Proposing filing rules', marker: 'You look at how the owner of a mailbox files their mail' },
  { id: 'mail_rule_match', label: 'Matching mail to filing rules', marker: 'You decide which email messages match which filing rules' },
  { id: 'mail_chat', label: 'Mail chat', marker: 'You help the user with their email' },
  { id: 'mail_spam', label: 'Checking for spam', marker: 'You decide whether email threads are junk' },
  { id: 'mail_sender', label: 'Sorting senders', marker: 'You profile the senders of one person' },
  { id: 'mail_filing', label: 'Suggesting folders', marker: 'You suggest which folder informative email' },
  { id: 'mail_folders', label: 'Reading folder names', marker: 'You label mail folders' },
  { id: 'mail_ask', label: 'Questions about your mail', marker: 'You answer questions about the user\'s own mailbox' },
]

/** Mail chat and a question about the mailbox are loops that send the same conversation again at each step, so they are cached like the writer's chat. */
export const MAIL_CACHED_TYPES: readonly string[] = ['chat', 'mail_chat', 'mail_ask']

/** Where the running total of mail model calls is kept, apart from the writer's. */
// The keys are the shared mail data part's (mail_data), which clears them on delete-all; the stored form is unchanged.
export { MAIL_SPEND_KEYS, MAIL_ACTIVITY_KEY } from '../mail-contract.js'
import { MAIL_ACTIVITY_KEY } from '../mail-contract.js'

export interface PromptMessage { role: string; content: string }

/** A mail step, else one of the writer's steps (the draft's claim check), else the plain chat. */
export function classifyMailCall(messages: readonly PromptMessage[]): CallType {
  return callTypeByOpening(messages, MAIL_CALL_TYPES) ?? callTypeByOpening(messages, CALL_TYPES) ?? CHAT_CALL
}

export function mailCallTypeLabel(id: string): string {
  return callTypeWords([...MAIL_CALL_TYPES, ...CALL_TYPES, CHAT_CALL].find((t) => t.id === id)?.label ?? id)
}

/**
 * The only things the dev mirror may be sent about a mail call: the type, the model and the token counts. Never a prompt, a
 * reply, a subject, a sender or an address. The mirror hook for Email builds its bundle through this.
 */
export function mailMirrorBundle(callType: string, model: string | undefined, usage: { inputTokens: number; outputTokens: number; cachedInputTokens?: number; estimated?: boolean }): Record<string, unknown> {
  return {
    callType: MAIL_CALL_TYPES.some((t) => t.id === callType) || CALL_TYPES.some((t) => t.id === callType) || callType === 'chat' ? callType : 'other',
    ...(model ? { model } : {}),
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    ...(usage.cachedInputTokens !== undefined ? { cachedInputTokens: usage.cachedInputTokens } : {}),
    ...(usage.estimated ? { estimated: true } : {}),
  }
}

/** Kinds of mail job; the activity record holds one of these and never a name from the mailbox. */
export const MAIL_JOB_KINDS = ['triage', 'summarise', 'voice', 'draft', 'rules', 'rule_match', 'chat', 'senders', 'filing', 'spam', 'folders'] as const
export type MailJobKind = (typeof MAIL_JOB_KINDS)[number]

// One log per store: its queue is what keeps two jobs that end together from overwriting each other. `epoch` moves on a delete.
const logs = new WeakMap<KeyValueStore, { log: ActivityLog; epoch: number }>()
function logOf(store: KeyValueStore): { log: ActivityLog; epoch: number } {
  let entry = logs.get(store)
  if (!entry) logs.set(store, (entry = { log: createActivityLog(store, MAIL_ACTIVITY_KEY), epoch: 0 }))
  return entry
}

/** For "delete all data": a job still running now will not write its record afterwards. */
export function forgetMailActivity(store: KeyValueStore): void {
  logOf(store).epoch++
}

export async function loadMailActivity(store: KeyValueStore): Promise<JobRecord[]> {
  return logOf(store).log.read()
}

export interface MailJobOptions {
  store: KeyValueStore
  now?: () => number
  spend: () => { usd: number; calls: number }
}

/**
 * Runs one mail job as a shared job (runtime, parts/job), which records it: the kind, outcome, time and the spend it caused (read
 * from `spend` before and after, so jobs that run at the same time each include what the other spent in between). The job's value or
 * error is passed on unchanged and nothing about an error's text is stored. `stopped` says the person asked it to stop.
 */
export async function runMailJob<T>(o: MailJobOptions & { kind: MailJobKind; stopped?: () => boolean }, job: () => Promise<T>): Promise<T> {
  const entry = logOf(o.store)
  const epoch = entry.epoch
  const activity: ActivityLog = { read: entry.log.read, record: (r) => (entry.epoch === epoch ? entry.log.record(r) : Promise.resolve()) }
  const runner = createJobRunner({ ...(o.now ? { clock: o.now } : {}), spend: { snapshot: o.spend }, activity })
  const kind = (MAIL_JOB_KINDS as readonly string[]).includes(o.kind) ? o.kind : 'other'
  let result: { value: T } | { error: unknown } | undefined
  const running = runner.start(`mail:${kind}`, async () => {
    try { result = { value: await job() } } catch (error) { result = { error } }
    // Only the record is affected: what the job returned or threw is what the caller gets.
    if (o.stopped?.()) throw new TurnAbortedError()
    if ('error' in result) throw result.error
  })
  await running.done
  await running.recorded
  if ('error' in result!) throw result.error
  return result!.value
}

/** The action of the Email app (and the folder-name reading of a local mailbox) as a job kind. */
const KIND_OF_ACTION: Readonly<Record<string, MailJobKind>> = {
  catchUp: 'triage', senders: 'senders', filing: 'filing', spam: 'spam', rules: 'rules', ask: 'chat', draft: 'draft', learnVoice: 'voice', oneLine: 'summarise', folders: 'folders',
}

/** What the Email app and the mailbox take to record a model job. */
export type MailJobRecorder = <T>(action: string, job: () => Promise<T>, stopped?: () => boolean) => Promise<T>

export function createMailJobRecorder(o: MailJobOptions & { onRecorded?: () => void }): MailJobRecorder {
  return async (action, job, stopped) => {
    try {
      return await runMailJob({ ...o, kind: KIND_OF_ACTION[action] ?? (action as MailJobKind), ...(stopped ? { stopped } : {}) }, job)
    } finally { o.onRecorded?.() }
  }
}
