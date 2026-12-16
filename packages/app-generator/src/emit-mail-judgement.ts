// A judgement over a mailbox port: the pieces that differ from a judgement over a folder of documents. The answer entry, the record and
// the prompt are written by the same code (emit-core.ts, judgementFile); this file says what the judgement is given (the threads of a
// mailbox, behind the privacy gate), how its step in an action reads (list the threads, judge them) and what the app brings for it.
// Nothing here opens a connection: the provider is platform code the host writes (see emit-mailbox.ts).
import type { DesignJudgement } from '@buildaharness/flow-spec/design'
import { camel, member, prop, str, type ImportCandidate } from './text.js'
import type { Dep } from './flow.js'
import type { JudgementInfo, Model } from './model.js'

const MAIL = '@buildaharness/runtime/mail'
const RUNTIME = '@buildaharness/runtime'

/** True when the judgement reads mail. */
export const readsMail = (j: Pick<JudgementInfo, 'mailbox'>): boolean => j.mailbox !== undefined

/** The function that makes the judgement's spec: it is given the threads of the mailbox, not a folder. */
export const mailJudgementSignature = (j: JudgementInfo): string => `export function ${j.fn}(items: MailThreadItems${clockParam(j.def)}): JudgeSpec<Thread, ${j.entryType}, ${j.recordType}> {`

export const MAIL_JUDGEMENT_PARTS: string[] = [
  '// id (the thread), basis (a thread is judged again when mail is added to it), render (the privacy gate again, then the wrapped text) and',
  '// readId',
  '...mailJudgeParts(items),',
]

/**
 * The parts line of a mail judgement: with `thread_view`, what a model is shown of a thread is set (header, messages, body characters). A
 * judgement that keeps a date from its answer (`normalise`) weighs deadlines, so its requests say today's date.
 */
export function mailJudgePartsLine(def: Pick<DesignJudgement, 'thread_view' | 'normalise'>): string {
  const v = def.thread_view ?? {}
  const options = [Object.keys(def.normalise ?? {}).length ? 'today: true' : '', v.header !== undefined ? `header: ${str(v.header)}` : '', v.messages !== undefined ? `maxMessages: ${v.messages}` : '', v.body_chars !== undefined ? `maxBodyChars: ${v.body_chars}` : ''].filter(Boolean)
  return options.length ? `...mailJudgeParts(items, { ${options.join(', ')} }),` : MAIL_JUDGEMENT_PARTS[2]!
}

/** True when the judgement over a mailbox is the junk one (signals, sender profiles, guards): `junk` is declared. */
export const isJunkJudgement = (j: Pick<JudgementInfo, 'mailbox' | 'def'>): boolean => j.mailbox !== undefined && j.def.junk !== undefined

/** What the junk call of an action reads beyond its own judgement: the stores of the records it names. */
export interface JunkCallContext {
  j: JudgementInfo
  judgements: ReadonlyMap<string, JudgementInfo>
  mailbox: string
  ask: string
  store: string
  /** The code that gives a store of a record kind (a dependency). */
  storeOf(judgement: JudgementInfo): string
  /** `again` as the flow reads it, when the step has the input. */
  again?: string
}

/**
 * The lines that judge a mailbox for spam (parts.mail_junk): the junk call of the runtime, not `judgeBatchFrom`. The signals are learned from the
 * mailbox, a sender with a kind is decided from its profile, and the reply guard reads the review records the design names; the guards only ever
 * lower a spam call. `thread_view` sets the messages and characters shown. The result is read like a judgement's.
 */
export function junkCallLines(c: JunkCallContext): string[] {
  const d = c.j.def.junk!
  const owner = (records: string): JudgementInfo => [...c.judgements.values()].find((x) => x.def.records === records)!
  const lines = [`await classifyMailJunk(${c.mailbox}, {`, `  ask: ${c.ask},`, `  store: ${c.store},`, `  system: ${c.j.fn}(${c.mailbox}).system,`]
  if (d.signals === 'none') lines.push("  signals: 'none',")
  if (d.learn) lines.push(`  learn: { ${Object.entries({ minSender: d.learn.min_sender, minDomain: d.learn.min_domain, minPurity: d.learn.min_purity }).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${v}`).join(', ')} },`)
  if (d.profiles) lines.push(`  profiles: ${c.storeOf(owner(d.profiles.records))} as never,`)
  if (d.reply_guard) lines.push(`  replyGuard: ${c.storeOf(owner(d.reply_guard.records))},`)
  if (c.j.def.batch_size !== undefined) lines.push(`  batchSize: ${c.j.constant}.batchSize,`)
  if (c.j.def.concurrency !== undefined) lines.push(`  concurrency: ${c.j.constant}.concurrency,`)
  if (c.j.def.thread_view?.messages !== undefined) lines.push(`  messagesPerThread: ${c.j.def.thread_view.messages},`)
  if (c.j.def.thread_view?.body_chars !== undefined) lines.push(`  maxBodyChars: ${c.j.def.thread_view.body_chars},`)
  if (c.again) lines.push(`  ...(${c.again} ? { again: true } : {}),`)
  lines.push('  shouldStop: ctx.shouldStop,', '  signal: ctx.signal,', '})')
  return lines
}

/** What a judgement file over a mailbox imports besides the usual. */
export const mailJudgementImports: ImportCandidate[] = [
  { module: MAIL, name: 'mailJudgeParts' },
  { module: MAIL, name: 'MailThreadItems', type: true },
  { module: MAIL, name: 'Thread', type: true },
]

/** What an action that judges a mailbox imports. */
export const mailActionImports: ImportCandidate[] = [
  { module: RUNTIME, name: 'judgeBatchFrom' },
  { module: MAIL, name: 'MailThreadItems', type: true },
  { module: MAIL, name: 'classifyMailJunk' },
]

/** The dependency an action has on the mailbox of a judgement: a function, so a mailbox that is not connected fails when asked, not when the app starts. */
export function mailboxDep(name: string, readSetting: string): Dep {
  return {
    key: `${camel(name)}Mailbox`,
    type: '() => MailThreadItems',
    wire: `() => connectMailbox(platform.mailbox, ${str(name)}, ${member('config', readSetting)} === true)`,
  }
}

// -- what a judgement's record has besides the answer (record_fields, normalise, pin) ------------------------------------------------

type RecordField = { clock: true } | { value: string | number | boolean }

/** A judgement with a clock field takes the time as a parameter (default: the real time), so a test can fix it. */
export const clockParam = (def: DesignJudgement): string => (Object.values(def.record_fields ?? {}).some((f) => 'clock' in f) ? ', now: () => string = () => new Date().toISOString()' : '')

/** The lines of the record's type for the record fields. */
export const recordFieldTypes = (def: DesignJudgement): string[] =>
  Object.entries(def.record_fields ?? {}).map(([key, f]: [string, RecordField]) => `${prop(key)}: ${'clock' in f ? 'string' : typeof f.value}`)

/** The lines of the record the answer makes for the record fields. */
export const recordFieldLines = (def: DesignJudgement): string[] =>
  Object.entries(def.record_fields ?? {}).map(([key, f]: [string, RecordField]) => `${prop(key)}: ${'clock' in f ? 'now()' : JSON.stringify(f.value)},`)

/** An answer field kept as a full ISO time; one that is not a date is left out. */
export const normalisedLine = (key: string, value: string): string =>
  `...(${value} !== undefined && !Number.isNaN(Date.parse(${value})) ? { ${prop(key)}: new Date(Date.parse(${value})).toISOString() } : {}),`

/** The option that makes a stored record with the pin's value a person's decision, for the store of one record kind. */
export function pinnedOption(m: Pick<Model, 'judgements'>, record: string): string {
  const pin = [...m.judgements.values()].find((j) => j.def.records === record)?.def.pin
  return pin ? `, { pinned: (r) => ${member('r', pin.field)} === ${JSON.stringify(pin.equals)} }` : ''
}
