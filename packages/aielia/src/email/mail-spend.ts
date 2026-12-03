import { callTypeByOpening, createActivityLog, createJobRunner, type CallType, type SettingsStore as KeyValueStore } from '../shared-parts.js'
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
  return [...MAIL_CALL_TYPES, ...CALL_TYPES, CHAT_CALL].find((t) => t.id === id)?.label ?? id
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
export const MAIL_JOB_KINDS = ['triage', 'summarise', 'voice', 'draft', 'rules', 'rule_match', 'chat'] as const
export type MailJobKind = (typeof MAIL_JOB_KINDS)[number]

export async function loadMailActivity(store: KeyValueStore): Promise<JobRecord[]> {
  return createActivityLog(store, MAIL_ACTIVITY_KEY).read()
}

/**
 * Runs one mail job as a shared job (runtime, parts/job), which records it: the kind, outcome, time and the spend it caused (read
 * from `spend` before and after). An error is recorded and rethrown unchanged; nothing about its text is stored.
 */
export async function runMailJob<T>(
  o: { store: KeyValueStore; kind: MailJobKind; now?: () => number; spend: () => { usd: number; calls: number } },
  job: () => Promise<T>,
): Promise<T> {
  const runner = createJobRunner({ ...(o.now ? { clock: o.now } : {}), spend: { snapshot: o.spend }, activity: createActivityLog(o.store, MAIL_ACTIVITY_KEY) })
  const kind = (MAIL_JOB_KINDS as readonly string[]).includes(o.kind) ? o.kind : 'other'
  let thrown: unknown
  const running = runner.start(`mail:${kind}`, () => job().catch((e: unknown) => { thrown = e; throw e }))
  const outcome = await running.done
  await running.recorded
  if (outcome.status === 'done') return outcome.value
  // A job that threw the runtime's own stop is recorded as stopped; either way its error is passed on unchanged.
  throw thrown
}
