/**
 * SMTP transport for send_email (adoption plan F2, path (a)).
 *
 * Node-only: it lazy-loads `nodemailer` inside the factory so a static import never reaches the
 * browser bundle (assistant.ts/index.ts, which chat-ui bundles, must not pull node deps). Wired in
 * only by Node callers (cli.ts), the same split shell-executor.ts / node-fs-backend.ts use. The
 * pure-`fetch` Resend transport in email.ts is the browser-safe alternative.
 */
import { PARTIAL_DELIVERY_ERROR, type PartialDelivery } from '@buildaharness/runtime'
import { EmailDeliveryError, type EmailMessage, type SendEmail } from './email.js'
import { parseAddressList } from './mail-contract.js'

/** The server took the message for some recipients only: whoever carried out the approval closes it (see partialDeliveryOf). */
export class EmailPartlyDeliveredError extends EmailDeliveryError {
  readonly sentTo: string[]
  readonly notSentTo: string[]
  constructor(detail: string, { sentTo, notSentTo }: PartialDelivery) {
    super('smtp', detail)
    this.name = PARTIAL_DELIVERY_ERROR
    this.sentTo = sentTo
    this.notSentTo = notSentTo
  }
}

export interface SmtpSenderOptions {
  host: string
  port: number
  /** true for implicit TLS (port 465); false for STARTTLS (587) or plain (25). */
  secure?: boolean
  auth?: { user: string; pass: string }
  /** Default sender address, used when a message omits `from`. */
  from: string
}

/**
 * SMTP transport via nodemailer. All connection details come from config
 * (ASSISTANT_EMAIL_SMTP_* / config.json), never from the model. `nodemailer` is a dependency of
 * this package but imported dynamically so it is only loaded when SMTP is actually configured.
 */
export function createSmtpSender(options: SmtpSenderOptions): SendEmail {
  /** Messages the server took for only some recipients, with why: the same message is not handed over again. */
  const partlySent = new Map<string, { report: string; delivery: PartialDelivery }>()
  return async (message: EmailMessage) => {
    // Every address is checked before anything is sent: nodemailer drops one it cannot read and sends to the rest.
    const [to, cc, bcc] = (['to', 'cc', 'bcc'] as const).map((field) => {
      try {
        return parseAddressList(message[field]).map((a) => a.address)
      } catch (err) {
        throw new EmailDeliveryError('smtp', `nothing was sent: in "${field}", ${err instanceof Error ? err.message : String(err)}`)
      }
    }) as [string[], string[], string[]]
    if (to.length === 0) throw new EmailDeliveryError('smtp', 'nothing was sent: there is no "to" recipient')
    const mail = { from: message.from ?? options.from, to, cc, bcc, subject: message.subject, text: message.body }
    const key = JSON.stringify(mail)
    const earlier = partlySent.get(key)
    if (earlier) throw new EmailPartlyDeliveredError(`not sent again. ${earlier.report}`, earlier.delivery)
    let nodemailer: typeof import('nodemailer')
    try {
      nodemailer = await import('nodemailer')
    } catch (err) {
      throw new EmailDeliveryError(
        'smtp',
        `could not load nodemailer (${err instanceof Error ? err.message : String(err)}) — reinstall @buildaharness/aielia`,
      )
    }
    const transport = nodemailer.createTransport({
      host: options.host,
      port: options.port,
      secure: options.secure ?? options.port === 465,
      auth: options.auth,
    })
    try {
      const info = await transport.sendMail(mail)
      const approved = [...new Set([...to, ...cc, ...bcc].map((a) => a.toLowerCase()))]
      const accepted = info.accepted.map(String)
      const rejected = info.rejected.map(String)
      // Nobody took it: an ordinary failure, nothing was sent.
      if (accepted.length === 0) throw new EmailDeliveryError('smtp', `nothing was sent: the server refused ${approved.join(', ')}`)
      if (rejected.length > 0 || accepted.length < approved.length) {
        // Too late to stop it: the server has the message for the others. Say exactly who is missing.
        const missing = rejected.length > 0 ? rejected.join(', ') : `${approved.length - accepted.length} of ${approved.join(', ')}`
        const report = `The message was sent only in part. NOT sent to: ${missing}. Already sent to: ${accepted.join(', ')}. Sending it again as it is would reach those twice: write a new message to the missing recipients only.`
        const taken = new Set(accepted.map((a) => a.toLowerCase()))
        const delivery: PartialDelivery = { sentTo: accepted, notSentTo: rejected.length > 0 ? rejected : approved.filter((a) => !taken.has(a)) }
        partlySent.set(key, { report, delivery })
        throw new EmailPartlyDeliveredError(report, delivery)
      }
      return { provider: 'smtp', id: typeof info.messageId === 'string' ? info.messageId : undefined }
    } catch (err) {
      if (err instanceof EmailDeliveryError) throw err
      throw new EmailDeliveryError('smtp', err instanceof Error ? err.message : String(err))
    } finally {
      transport.close()
    }
  }
}
