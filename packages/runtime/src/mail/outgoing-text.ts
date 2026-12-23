/**
 * The one check on text that is about to leave (Email's send path and chat's `send_email`): it must not still carry
 * a marked gap or an unverified mark. Pure and browser-safe; each caller turns the returned problem into its own error.
 *
 * Gap rule: any opening gap marker, closed or not, blocks (structure, not language).
 *
 * Unverified rule (minimal): text carrying the `[unverified:` mark is never sent as it stands. The person clears it by
 * editing the text so the mark is gone, which means they have been shown the claim and decided; nothing else (and
 * never the model's own say-so) lifts it. The mark is found by its delimiter, not by wording.
 */

export const GAP_OPEN = '[[GAP:'
export const GAP_CLOSE = ']]'
export const UNVERIFIED_MARK = '[unverified:'

export interface DraftGap {
  question: string
  /** Offset of the opening marker in the text. */
  at: number
}

/** Every gap marker in the text, found by its delimiters (structure, not language). */
export function findGaps(body: string): DraftGap[] {
  const gaps: DraftGap[] = []
  let from = 0
  for (;;) {
    const open = body.indexOf(GAP_OPEN, from)
    if (open === -1) break
    const close = body.indexOf(GAP_CLOSE, open + GAP_OPEN.length)
    if (close === -1) break
    gaps.push({ question: body.slice(open + GAP_OPEN.length, close).trim(), at: open })
    from = close + GAP_CLOSE.length
  }
  return gaps
}

export type OutgoingTextProblem = { code: 'unfilled_gap' | 'unverified_text'; message: string }

/** The first problem with the subject and body, or undefined when they may go. */
export function checkOutgoingText(subject: string, body: string): OutgoingTextProblem | undefined {
  if (subject.includes(GAP_OPEN) || body.includes(GAP_OPEN)) {
    const asked = [...findGaps(subject), ...findGaps(body)].map((g) => g.question).join('; ')
    return { code: 'unfilled_gap', message: `The message still has a gap to fill in${asked ? `: ${asked}` : ''}${/[.?!]$/.test(asked) ? '' : '.'} Fill it in or remove it before sending.` }
  }
  if (subject.includes(UNVERIFIED_MARK) || body.includes(UNVERIFIED_MARK)) {
    return { code: 'unverified_text', message: 'The message still has text marked as unverified. Check each marked claim and remove the mark (or the claim) before sending.' }
  }
  return undefined
}
