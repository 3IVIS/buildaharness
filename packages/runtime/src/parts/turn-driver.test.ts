import { describe, expect, it } from 'vitest'
import { createLineDispatcher, createTurnDriver, type DriverResult, type DriverTurnRequest } from './turn-driver'
import { createSessionState } from './session-handlers'

type Progress = { planTasks?: { id: string }[] }
type Step = { summary: string }

function setup(results: Partial<DriverResult>[], answers: { select?: string[]; line?: string[] } = {}) {
  const said: string[] = []
  const written: string[] = []
  const calls: { message: string; request: DriverTurnRequest<Progress, Step> }[] = []
  const remembered: unknown[] = []
  const select = [...(answers.select ?? [])]
  const line = [...(answers.line ?? [])]
  const session = createSessionState()
  const queue = [...results]
  const driver = createTurnDriver<DriverResult, Progress, Step, string, { description: string }[]>(
    {
      session,
      wording: {
        noTrace: { fastPath: 'fast', stagedAction: (k, r) => `staged ${k} ${r}`, messageApproval: (r) => `msg ${r}`, planApproval: (r, h) => `plan ${r}${h ?? ''}` },
        approvalLabels: () => ({ kindLabel: 'write', promptText: 'Apply this write?' }),
        approvalOptions: [{ key: 'y', label: 'Yes' }, { key: 'a', label: 'Always' }, { key: 'n', label: 'No' }],
        planApprovalOptions: [{ key: 'y', label: 'Approve' }, { key: 'd', label: 'Later' }, { key: 'n', label: 'Decline' }],
        defaultApprovalReason: 'needs approval',
        defaultClarificationReason: 'needs clarification',
        missingPlanApprovalIdReason: 'no id',
      },
      say: (t) => said.push(t),
      write: (t) => written.push(t),
      sanitize: (t) => t.replace(/\u001b/g, ''),
      askSelect: async (_q, options) => {
        said.push(`options:${options.map((o) => o.key).join('')}`)
        return select.shift() ?? 'n'
      },
      askLine: async () => line.shift() ?? '',
      inputUnavailable: () => false,
      runTurn: async (message, request) => {
        calls.push({ message, request })
        if (message === 'boom') throw new Error('down')
        return { status: 'ok', reply: 'hi', ...(queue.shift() ?? {}) } as DriverResult
      },
      showProgress: () => undefined,
      clearProgress: () => undefined,
      showToolStep: (step) => said.push(`step:${step.summary}`),
      approvalMemory: { covers: (scope) => scope === 'known', remember: (scope) => void remembered.push(scope) },
      actionScope: async () => 'scope',
      messageScope: () => undefined,
      recordDeclinedRequest: async (message, reason) => void said.push(`declined:${message}:${reason}`),
      present: (result) => (result.status === 'escalated' ? { kind: 'escalation', reason: 'because', noTraceReason: 'esc' } : { kind: 'reply', hints: {} }),
      price: (u) => u,
      formatNextSteps: () => 'next',
      errorText: (err) => `[error] ${(err as Error).message}`,
    },
    '> plan',
    false,
  )
  return { driver, said, written, calls, remembered, session }
}

describe('turn driver', () => {
  it('prints a whole reply when nothing streamed', async () => {
    const t = setup([{ reply: 'hello' }])
    await t.driver.handleTurn('hi')
    expect(t.said.at(-1)).toBe('\nAielia> hello\n')
    expect(t.calls[0]!.request.approved).toBe(false)
  })

  it('stages a write: asks, remembers "always" and resumes with the pending id', async () => {
    const t = setup([{ status: 'needs_approval', pendingActionId: 'p1', reason: 'why' }, {}], { select: ['a'] })
    await t.driver.handleTurn('do it')
    expect(t.said).toContain('\n[needs approval — write] why')
    expect(t.remembered).toEqual(['scope'])
    expect(t.calls[1]).toMatchObject({ message: 'do it', request: { approved: true, pendingActionId: 'p1' } })
  })

  it('records a declined message-level approval and cancels', async () => {
    const t = setup([{ status: 'needs_approval', riskLevel: 'HIGH' }], { select: ['n'] })
    await t.driver.handleTurn('rm it')
    expect(t.said).toContain('declined:rm it:needs approval')
    expect(t.said.at(-1)).toBe('Cancelled.\n')
    expect(t.session.lastNoTraceReason).toBe('msg declined')
    expect(t.calls).toHaveLength(1)
  })

  it('collects a clarification answer and resumes by id', async () => {
    const questions = [{ id: 'q1', question: 'Which?', options: [{ label: 'A' }, { label: 'B' }] }]
    const t = setup([{ status: 'needs_clarification', pendingClarificationId: 'c1', questions }, {}], { line: ['2', 's'] })
    await t.driver.handleTurn('go')
    expect(t.calls[1]!.request.pendingClarificationId).toBe('c1')
    expect(t.calls[1]!.request.clarificationAnswer).toEqual({ answers: [{ questionId: 'q1', kind: 'selected', selectedLabels: ['B'] }] })
  })

  it('leaves a plan pending when the user decides later', async () => {
    const snapshot = { template: 'x', tasks: [] } as never
    const t = setup([{ status: 'needs_plan_approval', planApprovalId: 'pl', planApproval: snapshot }], { select: ['d'] })
    await t.driver.handleTurn('plan it')
    expect(t.session.pendingPlanApproval?.id).toBe('pl')
    expect(t.said.at(-1)).toContain('Left pending')
  })

  it('reports an error and keeps going', async () => {
    const t = setup([])
    await t.driver.handleTurn('boom')
    expect(t.said.at(-1)).toBe('[error] down')
  })
})

describe('line dispatcher', () => {
  function make(goalGraph: boolean) {
    const log: string[] = []
    let next: { description: string }[] | undefined = [{ description: 'one' }, { description: 'two' }]
    const queued: string[] = []
    const dispatcher = createLineDispatcher({
      commands: { '/help': () => void log.push('help') },
      isQuit: (m) => m === 'exit',
      endSession: async () => void log.push('end'),
      say: (t) => void log.push(`say:${t}`),
      close: () => void log.push('close'),
      handleTurn: async (m) => void log.push(`turn:${m}`),
      driver: { nextSteps: () => next, setNextSteps: (n) => void (next = n) },
      goalGraphEnabled: () => goalGraph,
      steering: { enqueue: (m) => void queued.push(m), poll: () => [] },
      logQueuedMessage: () => undefined,
      enqueue: async (m) => void log.push(`enqueue:${m}`),
    })
    return { dispatcher, log, queued }
  }

  it('runs a picked next step as an ordinary message, never as a command', async () => {
    const { dispatcher, log } = make(false)
    await dispatcher.dispatchOne('2')
    expect(log).toEqual(['say:  → two', 'turn:two'])
  })

  it('does not take an inherited property for a command', async () => {
    const { dispatcher, log } = make(false)
    await dispatcher.dispatchOne('constructor x')
    expect(log).toEqual(['turn:constructor x'])
  })

  it('quits once and ignores later lines', async () => {
    const { dispatcher, log } = make(false)
    await dispatcher.dispatchOne('exit')
    await dispatcher.dispatchOne('/help')
    expect(log).toEqual(['end', 'say:Exiting.', 'close'])
  })

  it('queues a plain message that arrives during a turn when the goal graph is on', async () => {
    const { dispatcher, log, queued } = make(true)
    const pending = dispatcher.dispatchOne('first')
    await dispatcher.routeMessage('second')
    await pending
    expect(queued).toEqual(['second'])
    await dispatcher.routeMessage('/help')
    expect(log).toContain('enqueue:/help')
  })
})
