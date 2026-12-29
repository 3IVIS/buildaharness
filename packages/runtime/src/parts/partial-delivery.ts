// A message the server took for some recipients and not for others. It cannot be taken back and must not be sent again as it is,
// so whoever carried out the approval closes it and says who got it. A transport says so by throwing an error of this shape.

export interface PartialDelivery {
  sentTo: string[]
  notSentTo: string[]
}

export const PARTIAL_DELIVERY_ERROR = 'PartialDeliveryError'

/** Who did and did not get the message, when `error` says a send reached only some; undefined for any other failure. Read by name, so it holds across bundles. */
export function partialDeliveryOf(error: unknown): PartialDelivery | undefined {
  const e = error as { name?: unknown; sentTo?: unknown; notSentTo?: unknown } | null | undefined
  return e?.name === PARTIAL_DELIVERY_ERROR && Array.isArray(e.sentTo) && Array.isArray(e.notSentTo)
    ? { sentTo: e.sentTo.map(String), notSentTo: e.notSentTo.map(String) }
    : undefined
}

/** What the person is told once the approval of such a message is closed. */
export const partialDeliveryReport = (subject: string, delivery: PartialDelivery): string =>
  `The email "${subject}" was sent only in part. Sent to: ${delivery.sentTo.join(', ')}. NOT sent to: ${delivery.notSentTo.join(', ')}. ` +
  'This approval is closed and will not send it again. To reach the others, ask for a new message to them only.'
