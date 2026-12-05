/**
 * Part: delivery of one message through the Resend HTTP API: a single authenticated POST of a JSON body (sender, recipients, subject, plain
 * text), in Node and in the browser. The key and the sender come from the app's settings, never from the model. A network failure and a
 * non-success answer both become the app's delivery error (the answer's first 300 characters are kept as detail); a success returns the
 * provider's message id when it gave one. The message shape, the error type and the address check are the app's.
 */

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
    const payload: Record<string, unknown> = {
      from: message.from ?? options.from,
      to: [message.to],
      subject: message.subject,
      text: message.body,
    }
    if (message.cc) payload.cc = [message.cc]
    if (message.bcc) payload.bcc = [message.bcc]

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
