/**
 * Part: delivery of one message through the Resend HTTP API: a single authenticated POST of a JSON body (sender, recipients, subject, plain
 * text), in Node and in the browser. The key and the sender come from the app's settings, never from the model. A network failure and a
 * non-success answer both become the app's delivery error (the answer's first 300 characters are kept as detail); a success returns the
 * provider's message id when it gave one. The message shape, the error type and the address check are the app's.
 */

import { isLikelyEmailAddress } from './tool-server-support'

export interface TransportMessage {
  to: string
  subject: string
  body: string
  from?: string
  cc?: string
  bcc?: string
}

export interface ResendTransportOptions {
  apiKey: string
  /** The verified sender address; Resend rejects a send with none. */
  from: string
  /** The fetch to use; defaults to the global one. */
  fetchImpl?: typeof fetch
}

export interface ResendTransportResult {
  id?: string
  provider: 'resend'
}

/** The sender: throws at once when there is no fetch, else a function that sends one message or throws `deliveryError(detail)`. */
export function createResendTransport<M extends TransportMessage>(
  options: ResendTransportOptions,
  deliveryError: (detail: string) => Error,
  endpoint = 'https://api.resend.com/emails',
): (message: M) => Promise<ResendTransportResult> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  if (typeof fetchImpl !== 'function') {
    throw new Error('createResendSender: no fetch implementation available in this environment')
  }
  return async (message: M): Promise<ResendTransportResult> => {
    // Every address is checked before the request: the provider takes a message whole or not at all, so none is left out.
    const list = (field: 'to' | 'cc' | 'bcc'): string[] => {
      const addresses = (message[field] ?? '').split(',').map((a) => a.trim()).filter(Boolean)
      const bad = addresses.find((a) => !isLikelyEmailAddress(a))
      if (bad) throw deliveryError(`nothing was sent: "${bad}" in "${field}" is not a valid email address`)
      return addresses
    }
    const to = list('to')
    const cc = list('cc')
    const bcc = list('bcc')
    if (to.length === 0) throw deliveryError('nothing was sent: there is no "to" recipient')
    const payload: Record<string, unknown> = {
      from: message.from ?? options.from,
      to,
      subject: message.subject,
      text: message.body,
    }
    if (cc.length) payload.cc = cc
    if (bcc.length) payload.bcc = bcc

    let response: Response
    try {
      response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${options.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      })
    } catch (err) {
      throw deliveryError(err instanceof Error ? err.message : String(err))
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw deliveryError(`HTTP ${response.status}${detail ? ` — ${detail.slice(0, 300)}` : ''}`)
    }
    const parsed = (await response.json().catch(() => ({}))) as { id?: string }
    return { provider: 'resend', id: parsed.id }
  }
}

/** The settings that decide which transport sends: email on, a sender address, a provider and what that provider needs. */
export interface EmailSenderSettings {
  enableEmail?: boolean
  emailFrom?: string
  emailProvider?: string
  smtpHost?: string
  smtpPort?: number
  smtpUser?: string
  smtpPass?: string
  resendApiKey?: string
}

/**
 * The transport the settings name, or undefined when email is off or not fully set up (no sender, no provider, or the provider's own fields missing).
 * The two builders are the app's (the SMTP one is Node-only, so a browser build passes none for it); the choice and the fields each one needs are shared.
 */
export function emailSenderFor<S>(
  settings: EmailSenderSettings,
  make: {
    smtp?: (options: { host: string; port: number; auth?: { user: string; pass: string }; from: string }) => S
    resend?: (options: { apiKey: string; from: string }) => S
  },
): S | undefined {
  if (!settings.enableEmail || !settings.emailFrom) return undefined
  if (settings.emailProvider === 'smtp' && settings.smtpHost && settings.smtpPort) {
    return make.smtp?.({
      host: settings.smtpHost,
      port: settings.smtpPort,
      auth: settings.smtpUser && settings.smtpPass ? { user: settings.smtpUser, pass: settings.smtpPass } : undefined,
      from: settings.emailFrom,
    })
  }
  if (settings.emailProvider === 'resend' && settings.resendApiKey) return make.resend?.({ apiKey: settings.resendApiKey, from: settings.emailFrom })
  return undefined
}
