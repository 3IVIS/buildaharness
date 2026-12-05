/**
 * Part: accepting several proposed replacements in one go. They are taken from the end of the text to the start, so an earlier one keeps its
 * place while the later ones change the text; one that no longer fits is skipped and counted, never forced. Generic over the app's record and
 * proposal types: the single accept (which also closes what the proposal was written for) is the app's. Pure.
 */

export type AcceptStep<R> = { ok: true; meta: R; markdown: string } | { ok: false }

export interface BatchAccepted<R, P> {
  record: R
  text: string
  /** The proposals that were applied, in text order. */
  accepted: P[]
  /** How many no longer fitted the text. */
  skipped: number
}

export function acceptFromEnd<R, P extends { id: string; span: { start: number } }>(record: R, text: string, proposals: readonly P[], accept: (record: R, text: string, id: string) => AcceptStep<R>): BatchAccepted<R, P> {
  const ordered = [...proposals].sort((x, y) => y.span.start - x.span.start)
  let meta = record
  let md = text
  const accepted: P[] = []
  let skipped = 0
  for (const p of ordered) {
    const r = accept(meta, md, p.id)
    if (r.ok) {
      meta = r.meta
      md = r.markdown
      accepted.unshift(p)
    } else skipped++
  }
  return { record: meta, text: md, accepted, skipped }
}
