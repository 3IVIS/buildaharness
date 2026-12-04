import { describe, expect, it } from 'vitest'
import { createLoopPause, type LoopPausePorts } from './loop-pause'
import type { LoopStop } from './turn-stages'

type R = { status: string; note?: string }
interface Resume { live: unknown; pause: (stop: LoopStop) => Promise<R> }
const staged: LoopStop = { kind: 'needs_approval', reason: 'write a.txt', pendingActionId: 'p1', pendingActionKind: 'write' }

function make(over: Partial<LoopPausePorts<R, { trustApprovedSteps?: boolean; tasks: { id: string }[] }, string, string, Resume, { riskLevel: string }>> = {}) {
  const log: string[] = []
  const ports: LoopPausePorts<R, { trustApprovedSteps?: boolean; tasks: { id: string }[] }, string, string, Resume, { riskLevel: string }> = {
    resolveAction: async (sid, key, id, approved, msg, resume) => { log.push(`resolve ${id} ${approved} ${msg}`); return { status: 'ok', note: JSON.stringify(resume.live) } },
    resumeOptions: (live, pause) => ({ live, pause }),
    appendUserMessage: async (_s, _k, msg) => { log.push(`append ${msg}`) },
    trace: (e) => log.push(`trace ${e.kind}`),
    approvalRequested: (_s, c) => log.push(`approval ${c}`),
    skipPermissions: false,
    needsApproval: (s) => ({ status: 'needs_approval', note: s.pendingActionId }),
    escalated: (s, c) => ({ status: 'escalated', note: `${s.reason} ${c.riskLevel}` }),
    resumedClassification: { riskLevel: 'HIGH' },
    ...over,
  }
  return { ports, log }
}

describe('createLoopPause', () => {
  it('records the user message and waits for approval on a staged action', async () => {
    const { ports, log } = make()
    const { buildPauseResult } = createLoopPause(ports)
    expect(await buildPauseResult('s', 'k', 'hi', staged, { riskLevel: 'LOW' })).toEqual({ status: 'needs_approval', note: 'p1' })
    expect(log[0]).toBe('append hi')
  })
  it('does not record the user message again when the pause is reached while resuming', async () => {
    const { ports, log } = make()
    await createLoopPause(ports).buildPauseResult('s', 'k', 'hi', staged, { riskLevel: 'LOW' }, undefined, undefined, { resumed: true })
    expect(log.some((l) => l.startsWith('append'))).toBe(false)
  })
  it('applies the action at once under the skip switch, keeping the live callbacks for the resume', async () => {
    const { ports, log } = make({ skipPermissions: true })
    const result = await createLoopPause(ports).buildPauseResult('s', 'k', 'hi', staged, { riskLevel: 'LOW' }, undefined, undefined, { onToken: undefined })
    expect(result.status).toBe('ok')
    expect(log).toContain('resolve p1 true hi')
  })
  it('applies the running step of a trust-approved plan but not a batch confirmation', async () => {
    const plan = { trustApprovedSteps: true, tasks: [{ id: 't1' }] }
    const { ports } = make()
    const pause = createLoopPause(ports)
    expect((await pause.buildPauseResult('s', 'k', 'hi', staged, { riskLevel: 'LOW' }, plan, 't1')).status).toBe('ok')
    expect((await pause.buildPauseResult('s', 'k', 'hi', { ...staged, pendingActionKind: 'batch' }, { riskLevel: 'LOW' }, plan, 't1')).status).toBe('needs_approval')
    expect((await pause.buildPauseResult('s', 'k', 'hi', staged, { riskLevel: 'LOW' }, plan, 'other')).status).toBe('needs_approval')
  })
  it('escalates under the turn classification, and a further pause of a resume under the high-risk one', async () => {
    const { ports } = make()
    const pause = createLoopPause(ports)
    expect(await pause.buildPauseResult('s', 'k', 'hi', { kind: 'escalated', reason: 'gave up' }, { riskLevel: 'LOW' })).toEqual({ status: 'escalated', note: 'gave up LOW' })
    const resume = pause.loopResumeOptions('s', 'k', 'hi', { onToken: undefined })
    expect(await resume.pause({ kind: 'escalated', reason: 'again' })).toEqual({ status: 'escalated', note: 'again HIGH' })
  })
})
