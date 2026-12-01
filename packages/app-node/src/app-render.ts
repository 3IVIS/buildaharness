// A runtime app session (`createAppSession`) on a terminal: progress while an action runs, and each decision it staged shown and
// answered. The runtime's `runJob` / `reviewApproval` (in render.ts) do the same for a bare Job and for Approvals.
// Everything in an event or a decision may come from a model or a file, so every line goes through `oneLine` or `indentBlock`.
// Names the shared parts show are already escaped there (`escapeFileName`), so they are not escaped again.
import type { AppEvent, AppJob, AppOutcome, AppSession, Decision } from '@buildaharness/runtime'
import type { JobEvent } from '@buildaharness/runtime'
import type { CliHost } from './host.js'
import { formatJobEvent } from './render.js'
import { indentBlock, oneLine } from './terminal.js'

/** What a person sees while an action runs (progress, stages, notes). Other events (decisions, the end) are for the caller. */
export function formatAppEvent(event: AppEvent): string | undefined {
  return event.kind === 'count' || event.kind === 'stage' || event.kind === 'note' ? formatJobEvent(event as JobEvent) : undefined
}

/** A decision as the person is asked about it. */
export function formatDecision(decision: Decision): string {
  const d = decision
  return [
    `Needs approval: ${oneLine(d.summary)}`,
    ...(d.details ? [indentBlock(d.details)] : []),
    ...(d.items ?? []).map((item, i) => `  ${i + 1}) ${oneLine(item.label)}`),
    ...(d.warnings ?? []).map((w) => `  Warning: ${oneLine(w)}`),
    ...(d.reversible ? [] : ['  This cannot be undone.']),
  ].join('\n')
}

export interface AppJobRun<R> {
  outcome: AppOutcome<R>
  /** Every decision the action staged, in order. Answer them with `reviewDecision`. */
  decisions: Decision[]
}

/**
 * Prints an action's progress until it ends and collects its decisions. Ctrl+C asks it to stop after the current step, a second
 * one stops it at once. A stop or a failure is printed ("Stopped.", "Failed: ...") and comes back in `outcome`.
 */
export async function runAppJob<R>(host: CliHost, job: AppJob<R>): Promise<AppJobRun<R>> {
  const decisions: Decision[] = []
  let last = ''
  let asked = false
  const unsubscribe = job.subscribe((event) => {
    if (event.kind === 'decision') return void decisions.push(event.request)
    const line = formatAppEvent(event)
    if (line !== undefined && line !== last) host.print(line)
    last = line ?? last
  })
  const release = host.onInterrupt(() => {
    job.stop(asked ? 'hard' : 'soft')
    asked = true
  })
  try {
    const outcome = await job.done
    if (outcome.status === 'stopped') host.print('Stopped.')
    else if (outcome.status === 'failed') host.print(`Failed: ${oneLine(outcome.message)}`)
    return { outcome, decisions }
  } finally {
    release()
    unsubscribe()
  }
}

/** What is said of the result of an approved decision. Shapes are those of the shared file move and its undo. */
export function formatDecisionResult(result: unknown, o: { undoHint?: string } = {}): string[] {
  const r = (result ?? {}) as { declined?: boolean; moved?: string[]; failed?: { id: string; reason: string }[]; restored?: string[]; conflicts?: { id: string; reason: string }[]; refused?: string }
  const files = (n: number): string => `${n} file${n === 1 ? '' : 's'}`
  if (r.declined) return ['Declined; nothing was done.']
  if (Array.isArray(r.moved)) {
    return [`Moved ${files(r.moved.length)}.${o.undoHint ? ` ${o.undoHint}` : ''}`, ...(r.failed ?? []).map((f) => `  not moved: ${oneLine(f.id)}: ${oneLine(f.reason)}`)]
  }
  if (Array.isArray(r.restored)) {
    return [`Moved back ${files(r.restored.length)}.`, ...(r.conflicts ?? []).map((c) => `  left alone: ${oneLine(c.id)}: ${oneLine(c.reason.replace('_', ' '))}`), ...(r.refused ? [`Not undone: ${oneLine(r.refused)}`] : [])]
  }
  return ['Done.']
}

/** How often a decision that changed is shown again before giving up. */
const MAX_ASKS = 3

/**
 * Shows a decision as it is now and applies it only on a yes to what was shown. With more than one item the person may leave
 * some out. With nobody to ask (no terminal, or the non-interactive mode `decline`) it is declined. If it changed meanwhile the
 * new one is shown instead, up to three times. Prints the outcome and returns it: `done` also when the person declined.
 */
export async function reviewDecision(host: CliHost, session: AppSession, decision: Decision, o: { undoHint?: string } = {}): Promise<AppOutcome<unknown>> {
  let outcome: AppOutcome<unknown> = { status: 'failed', message: 'Not answered.', retryable: false, partial: false, unread: [] }
  for (let attempt = 1; attempt <= MAX_ASKS; attempt++) {
    host.print(formatDecision(decision))
    let items: string[] | undefined
    let approve = false
    const shown = decision.items ?? []
    if (shown.length > 1 && !host.nonInteractive) {
      const typed = await host.ask('Numbers to leave out (comma-separated, Enter for none): ')
      const numbers = (typed ?? '').split(/[\s,]+/).filter(Boolean).map(Number)
      // A number that names no item means the person meant something else: nothing is approved.
      if (typed === undefined || numbers.some((n) => !Number.isInteger(n) || n < 1 || n > shown.length)) {
        host.print('Nothing was approved.')
      } else {
        items = shown.filter((_, i) => !numbers.includes(i + 1)).map((item) => item.id)
        approve = items.length > 0
      }
    } else {
      approve = (await host.yesNo('Approve? (y/N) ')) === 'yes'
    }
    let next: Decision | undefined
    const answer = session.resolve(decision.id, { choice: approve ? 'approve' : 'decline', fingerprint: decision.fingerprint, ...(items ? { items } : {}) })
    answer.subscribe((e) => {
      if (e.kind === 'decision') next = e.request
    })
    outcome = await answer.done
    if (outcome.status === 'done') {
      for (const line of formatDecisionResult(outcome.result, o)) host.print(line)
      return outcome
    }
    host.print(outcome.status === 'failed' ? `Not done: ${oneLine(outcome.message)}` : 'Stopped.')
    if (!next) return outcome
    decision = next
  }
  return outcome
}
