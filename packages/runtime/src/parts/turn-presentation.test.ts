import { describe, expect, it } from 'vitest'
import { presentResult, type PresentationWording, type PresentableResult } from './turn-presentation'

const wording: PresentationWording<'write' | 'shell'> = {
  defaults: { approval: 'A', escalation: 'E', clarification: 'C', missingPlanApprovalId: 'M' },
  approvalLabels: (k) => ({ kindLabel: k ?? 'write', promptText: `ok ${k ?? 'write'}?` }),
  noTrace: { fastPath: 'fast', stopped: 'stopped', stagedAction: (l) => `staged ${l}`, messageApproval: () => 'msg', planApproval: () => 'plan', clarification: (r) => `clar ${r ?? ''}`, escalated: (r) => `esc ${r}` },
}
type R = PresentableResult<string, 'write' | 'shell', string, string, string>
const show = (r: Partial<R>) => presentResult({ status: 'ok', ...r } as R, wording)

describe('presentResult', () => {
  it('a reply carries hints as data and the fast-path reason only when the harness was skipped', () => {
    expect(show({ reply: 'hi', sources: [1, 2], planStatus: { completionPct: 40 }, nextSteps: [] })).toEqual({
      kind: 'reply', text: 'hi', riskLevel: undefined, noTraceReason: undefined,
      hints: { sourcesCount: 2, planCompletionPct: 40, contradictionNotice: undefined, reviewNotice: undefined, auditNotice: undefined, pausedNote: undefined, nextSteps: undefined },
    })
    expect(show({ harnessSkipped: true })).toMatchObject({ noTraceReason: 'fast' })
  })
  it('an approval is an action card with its labels, or a message gate', () => {
    expect(show({ status: 'needs_approval', pendingActionId: 'p', pendingActionKind: 'shell' })).toMatchObject({ scope: 'action', kindLabel: 'shell', promptText: 'ok shell?', noTraceReason: 'staged shell', reason: 'A' })
    expect(show({ status: 'needs_approval' })).toMatchObject({ scope: 'message', noTraceReason: 'msg' })
  })
  it('a clarification without questions or id falls back to an escalation', () => {
    expect(show({ status: 'needs_clarification', questions: ['q'], pendingClarificationId: 'c' })).toMatchObject({ kind: 'clarification', noTraceReason: 'clar ' })
    expect(show({ status: 'needs_clarification', questions: [] })).toMatchObject({ kind: 'escalation', reason: 'C', noTraceReason: 'clar no further detail' })
  })
  it('a plan approval needs its id; escalation and cancel use the defaults', () => {
    expect(show({ status: 'needs_plan_approval' })).toMatchObject({ kind: 'escalation', reason: 'M' })
    expect(show({ status: 'needs_plan_approval', planApprovalId: 'x' })).toMatchObject({ kind: 'plan_approval', planApprovalId: 'x' })
    expect(show({ status: 'escalated' })).toMatchObject({ reason: 'E', noTraceReason: 'esc E' })
    expect(show({ status: 'cancelled' })).toEqual({ kind: 'cancelled', noTraceReason: 'stopped' })
  })
})
