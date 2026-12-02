// A judgement over a mailbox port: the pieces that differ from a judgement over a folder of documents. The answer entry, the record and
// the prompt are written by the same code (emit-core.ts, judgementFile); this file says what the judgement is given (the threads of a
// mailbox, behind the privacy gate), how its step in an action reads (list the threads, judge them) and what the app brings for it.
// Nothing here opens a connection: the provider is platform code the host writes (see emit-mailbox.ts).
import { camel, member, str, type ImportCandidate } from './text.js'
import type { Dep } from './flow.js'
import type { JudgementInfo } from './model.js'

const MAIL = '@buildaharness/runtime/mail'
const RUNTIME = '@buildaharness/runtime'

/** True when the judgement reads mail. */
export const readsMail = (j: Pick<JudgementInfo, 'mailbox'>): boolean => j.mailbox !== undefined

/** The function that makes the judgement's spec: it is given the threads of the mailbox, not a folder. */
export const mailJudgementSignature = (j: JudgementInfo): string => `export function ${j.fn}(items: MailThreadItems): JudgeSpec<Thread, ${j.entryType}, ${j.recordType}> {`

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
