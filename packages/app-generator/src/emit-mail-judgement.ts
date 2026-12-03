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
