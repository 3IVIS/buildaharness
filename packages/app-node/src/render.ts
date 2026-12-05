// The shared job and approval events as terminal text. Everything in them may come from a model or a file.
import { progressText, type Approvals, type ApproveResult, type Job, type JobEvent, type JobOutcome, type Pending } from '@buildaharness/runtime'
import type { CliHost } from './host.js'
import { indentBlock, oneLine, stripTerminalControls } from './terminal.js'

const TONES = { good: 'ok', warn: 'warning', bad: 'failed' } as const
const ENDS = { done: 'Done.', stopped: 'Stopped.', failed: 'Failed.' } as const

/** One line for an event; a `text` event is a chunk of streamed output and has no newline of its own. */
export function formatJobEvent(event: JobEvent): string {
  switch (event.kind) {
    case 'count':
    case 'stage':
      return `  ${oneLine(progressText(event))}`
    case 'text':
      return stripTerminalControls(event.chunk)
    case 'note':
      return `  ${event.tone ? `${TONES[event.tone]}: ` : ''}${oneLine(event.text)}`
    case 'stop':
      return event.how === 'soft' ? 'Stopping after the current step. Press Ctrl+C again to stop now.' : 'Stopping now.'
    case 'end':
      return ENDS[event.outcome]
  }
}

/** Prints a job's events until it ends. Ctrl+C asks it to stop after the current step, a second one stops it at once. */
export async function runJob<R>(host: CliHost, job: Job<R>): Promise<JobOutcome<R>> {
  let midLine = false
  let asked = false
  let last = ''
  const unsubscribe = job.subscribe((event) => {
    const text = formatJobEvent(event)
    if (event.kind === 'text') {
      host.write(text)
      if (text) midLine = !text.endsWith('\n')
      return
    }
    if (midLine) host.write('\n')
    midLine = false
    if (text !== last) host.print(text)
    last = text
  })
  const release = host.onInterrupt(() => {
    job.stop(asked ? 'hard' : 'soft')
    asked = true
  })
  try {
    const outcome = await job.done
    if (outcome.status === 'failed') host.print(indentBlock(outcome.error instanceof Error ? outcome.error.message : String(outcome.error)))
    return outcome
  } finally {
    release()
    unsubscribe()
  }
}

/** What is about to be done. Details and warnings are indented so they cannot pass for the program's own lines. */
export function formatPending(pending: Pending): string {
  const { shown } = pending
  return [
    `Needs approval: ${oneLine(shown.summary)}`,
    ...(shown.details ? [indentBlock(shown.details)] : []),
    ...(shown.items ?? []).map((item, i) => `  ${i + 1}) ${oneLine(item.label)}`),
    ...(shown.warnings ?? []).map((warning) => `  Warning: ${oneLine(warning)}`),
    ...(shown.reversible ? [] : ['  This cannot be undone.']),
  ].join('\n')
}

export function formatApproveResult(result: ApproveResult<unknown>): string {
  switch (result.status) {
    case 'applied':
      return 'Done.'
    case 'not_applied':
      return `Not done: ${oneLine(result.error)} It is still waiting for approval.`
    case 'outcome_unknown':
      return `This may or may not have been done: ${oneLine(result.error)} Check before trying again.`
    case 'refused': {
      const why = { unknown: 'there is no such action', in_progress: 'it is already being handled', changed: 'it changed since it was shown', invalid: 'it cannot be checked' }[result.reason]
      return `Not done: ${why}.${result.error ? ` ${oneLine(result.error)}` : ''}`
    }
  }
}

export type ReviewOutcome =
  /** The person said yes; `result` says what then happened. */
  | { decision: 'approved'; result: ApproveResult<unknown> }
  /** The person (or `decline` mode) said no; the action was rejected. */
  | { decision: 'declined' }
  /** No answer could be read; the action is still pending and nothing was done. */
  | { decision: 'unanswered' }
  /** There was nothing that could be asked about. */
  | { decision: 'not_asked'; reason: 'unknown' | 'claimed' | 'cannot_be_checked' }

/** How often a changed action is shown again before giving up. */
const MAX_ASKS = 3

/**
 * Shows a staged action as it is now and applies it only on a yes to that preview. If it changed meanwhile, the new
 * preview is shown and asked about again.
 */
export async function reviewApproval(host: CliHost, approvals: Approvals, id: string): Promise<ReviewOutcome> {
  let pending = await approvals.get(id)
  for (let attempt = 1; ; attempt++) {
    const reason = !pending ? 'unknown' : pending.claimed ? 'claimed' : pending.fingerprint === '' ? 'cannot_be_checked' : undefined
    if (pending) host.print(formatPending(pending))
    if (reason || !pending) {
      host.print({ unknown: 'There is no such action.', claimed: 'This is being applied, or an earlier attempt did not finish. It is not run again.', cannot_be_checked: 'This cannot be checked, so it cannot be approved.' }[reason ?? 'unknown'])
      return { decision: 'not_asked', reason: reason ?? 'unknown' }
    }

    let items: string[] | undefined
    const shownItems = pending.shown.items
    if (shownItems && shownItems.length > 1 && !host.nonInteractive) {
      const typed = await host.ask('Numbers to leave out (comma-separated, Enter for none): ')
      if (typed === undefined) return { decision: 'unanswered' }
      const numbers = typed.split(/[\s,]+/).filter(Boolean).map(Number)
      // A number that names no item means the person meant something else: ask for nothing to be done.
      if (numbers.some((n) => !Number.isInteger(n) || n < 1 || n > shownItems.length)) {
        host.print('Not one of the numbers shown; nothing was done.')
        return { decision: 'unanswered' }
      }
      items = shownItems.filter((_, i) => !numbers.includes(i + 1)).map((item) => item.id)
      if (items.length === 0) {
        await approvals.reject(id)
        host.print('Everything was left out; nothing was done.')
        return { decision: 'declined' }
      }
    }

    const answer = await host.yesNo('Approve? (y/N) ')
    if (answer === 'none') return { decision: 'unanswered' }
    if (answer === 'no') {
      await approvals.reject(id)
      host.print('Declined; nothing was done.')
      return { decision: 'declined' }
    }
    const result = await approvals.approve(id, pending.fingerprint, items ? { items } : {})
    host.print(formatApproveResult(result))
    if (result.status === 'refused' && result.reason === 'changed' && result.current && attempt < MAX_ASKS) {
      pending = result.current
      continue
    }
    return { decision: 'approved', result }
  }
}
