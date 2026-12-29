// The mail steps of a stored run, as registered nodes (NodeHost): read messages behind the privacy gate, and send one
// drafted message to the recipients the step was written with, through the staged send of `mail_send`. Who receives it
// comes from the step's `config` only; the draft gives a subject and a body and nothing else. Whether a send waits for a
// person is the caller's (step_run holds a step with targets until it is approved or allowed). Browser-safe.
import { NotAppliedError } from '../parts/approval'
import type { FunctionNode } from '../parts/code-steps'
import { clipWithNote } from '../parts/turn-context'
import type { Folder, Message } from './model'
import type { MailSource } from './mail-source'
import { applyMailPrivacy, folderExcluded, mayReadMessage, type MailPrivacy } from './privacy'
import { EmailSendError, formatSendApproval, parseAddressList, SendCoordinator, type SendingProvider } from './mail-send'

export interface ReadMailStepPorts {
  source: MailSource
  /** The stored privacy settings of the account, read on every run (`loadMailPrivacy`). */
  privacy: () => MailPrivacy | Promise<MailPrivacy>
  now?: () => number
  /** The newest messages given on. Default 20. */
  maxMessages?: number
  /** The most of one message's text. Default 4,000 characters. */
  maxBodyChars?: number
}

export interface SendMailStepPorts {
  provider: SendingProvider
  /** Never sends, whatever the step says (a test run). */
  dryRun?: boolean
  /** Asked last, before anything leaves; throwing stops the send (a lost lock). */
  beforeSend?: () => void | Promise<void>
}

const PAGE = 100
/** The most messages looked through for one step. */
const MAX_SCANNED = 1000

const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim() : undefined)
const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

function folderNamed(folders: readonly Folder[], wanted: string | undefined): Folder | undefined {
  if (wanted === undefined) return folders.find((f) => f.kind === 'inbox')
  return folders.find((f) => f.id === wanted) ?? folders.find((f) => same(f.name, wanted)) ?? folders.find((f) => same(f.kind, wanted))
}

/**
 * `config`: `folder` (id, name or kind; default the inbox), `from` (one sender address), `sinceHours`. Gives
 * `{ text, count }`. It fails when the account may not be read or the folder is excluded; excluded senders are left out.
 */
export function createReadMailStep(ports: ReadMailStepPorts): FunctionNode {
  return {
    rerunSafe: true,
    async run(_input, config, signal) {
      const account = applyMailPrivacy(ports.source.account, await ports.privacy())
      if (!account.aieliaMayRead) throw new Error('reading this account\'s mail is switched off')
      const folders = await ports.source.listFolders()
      const wanted = text(config.folder)
      const folder = folderNamed(folders, wanted)
      if (!folder) throw new Error(wanted ? `there is no mail folder "${wanted}"` : 'the account has no inbox')
      if (folderExcluded(account.excludedFolders, folder)) throw new Error(`the folder "${folder.name}" is excluded from reading`)
      const hours = typeof config.sinceHours === 'number' && config.sinceHours > 0 ? config.sinceHours : undefined
      const since = hours === undefined ? undefined : new Date((ports.now ?? Date.now)() - hours * 3_600_000).toISOString()
      const from = text(config.from)
      const max = ports.maxMessages ?? 20
      const found: Message[] = []
      let pageToken: string | undefined
      let scanned = 0
      let more = false
      do {
        signal.throwIfAborted()
        const page = await ports.source.listMessages(folder.id, { limit: PAGE, pageToken, ...(since && { since }) })
        for (const message of page.items) {
          scanned++
          // the source may ignore `since`
          if (since && Date.parse(message.date) < Date.parse(since)) continue
          if (from && !same(message.from.address, from)) continue
          if (!mayReadMessage(account, message, folders)) continue
          if (found.length < max) found.push(message)
          else more = true
        }
        pageToken = page.nextPageToken
      } while (pageToken && !more && scanned < MAX_SCANNED)
      more ||= !!pageToken
      const blocks = found.map((m) => `From: ${m.from.address}\nDate: ${m.date}\nSubject: ${m.subject}\n\n${clipWithNote(m.textBody, ports.maxBodyChars ?? 4000)}`)
      if (more) blocks.push('[there are more messages than are shown]')
      return { count: found.length, text: blocks.join('\n\n---\n\n') }
    },
  }
}

const draftOf = (value: unknown): { subject: string; body: string } | undefined => {
  const draft = value as { subject?: unknown; body?: unknown } | null | undefined
  const subject = text(draft?.subject)
  const body = draft?.body
  if (!subject || typeof body !== 'string' || !body.trim() || subject.includes('\n') || subject.includes('\r')) return undefined
  return { subject, body }
}

/** The exact email a waiting send step would send, from what step_run shows as waiting. */
export function mailStepPreview(waiting: { targets: readonly string[]; content: Record<string, unknown> }): string | undefined {
  const draft = draftOf(waiting.content.draft)
  return draft && formatSendApproval({ to: waiting.targets.join(', '), subject: draft.subject, body: draft.body })
}

/** What a test says in place of sending: the whole email that would have gone, when there is one. */
export function notSentResult(input: Record<string, unknown>, config: Record<string, unknown>): { sent: false; text: string } {
  const to = (Array.isArray(config.to) ? config.to : []).filter((t): t is string => typeof t === 'string')
  const draft = draftOf(input.draft)
  const shown = draft ? `. It would ask to send this:\n\n${formatSendApproval({ to: to.join(', '), subject: draft.subject, body: draft.body })}` : ''
  return { sent: false, text: `not sent: this was a test${shown}` }
}

/**
 * `config.to`: the recipients; `config.dryRun`: do not send. Input `draft`: `{ subject, body }`. A failure where nothing
 * can have left throws `NotAppliedError`; one where it may have been sent throws `EmailSendError` (`maybe_sent`, or
 * `partly_sent` naming who got it). It is not safe to run again.
 */
export function createSendMailStep(ports: SendMailStepPorts): FunctionNode {
  return {
    rerunSafe: false,
    async run(input, config, signal) {
      if (ports.dryRun || config.dryRun === true) return notSentResult(input, config)
      try {
        const draft = draftOf(input.draft)
        if (!draft) throw new Error('there is no draft with a subject and a text to send')
        const to = (Array.isArray(config.to) ? config.to : []).map((entry) => {
          const parsed = typeof entry === 'string' ? parseAddressList(entry) : []
          if (parsed.length !== 1) throw new Error(`"${String(entry)}" is not one email address`)
          return parsed[0]!
        })
        const sender = new SendCoordinator(ports.provider)
        const staged = await sender.stage({ to, cc: [], bcc: [], subject: draft.subject, textBody: draft.body })
        await ports.beforeSend?.()
        signal.throwIfAborted()
        const sent = await sender.approve(staged.id, staged.fingerprint)
        return { sent: true, messageId: sent.messageId, text: `Sent "${draft.subject}" to ${to.map((a) => a.address).join(', ')}` }
      } catch (e) {
        if (e instanceof EmailSendError && (e.code === 'maybe_sent' || e.code === 'partly_sent')) throw e
        throw new NotAppliedError(e instanceof Error ? e.message : String(e))
      }
    },
  }
}
