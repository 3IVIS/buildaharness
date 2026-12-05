import { describe, it, expect } from 'vitest'
import {
  accumulateUsage, initialLiveTurn, liveTurnReducer, resolveEntry, removeUndoneEntries, restoredEntries, decideSubmit, splitCommand,
  settingsSaveTiming, mergeQueuedSettings, declineHandling, enqueueMessage, planTurnEnd, retryFields, turnEntryFor, isReplyEntry,
} from './chat-app-state'

type E = { id: string; kind: string; resolution?: string; pendingActionId?: string }
const e = (id: string, kind: string, extra: Partial<E> = {}): E => ({ id, kind, ...extra })

describe('chat app state', () => {
  it('adds usage and keeps the cost only when a turn has one', () => {
    expect(accumulateUsage(undefined, { inputTokens: 1, outputTokens: 2 })).toEqual({ inputTokens: 1, outputTokens: 2, costUsd: undefined })
    expect(accumulateUsage({ inputTokens: 1, outputTokens: 2, costUsd: 0.5 }, { inputTokens: 3, outputTokens: 4, costUsd: 0.25 })).toEqual({ inputTokens: 4, outputTokens: 6, costUsd: 0.75 })
    expect(accumulateUsage({ inputTokens: 1, outputTokens: 2, costUsd: 0.5 }, { inputTokens: 1, outputTokens: 1 }).costUsd).toBe(0.5)
  })
  it('runs the live turn from start to end', () => {
    let s = initialLiveTurn<string, number>()
    s = liveTurnReducer(s, { type: 'start', stoppable: true, at: 5 })
    s = liveTurnReducer(s, { type: 'token', token: 'a' })
    s = liveTurnReducer(s, { type: 'token', token: 'b' })
    s = liveTurnReducer(s, { type: 'step', step: 1 })
    s = liveTurnReducer(s, { type: 'progress', progress: 'p' })
    expect(s).toEqual({ busy: true, progress: 'p', streamingText: 'ab', liveToolSteps: [1], stoppable: true, startedAt: 5 })
    expect(liveTurnReducer(s, { type: 'end' })).toEqual(initialLiveTurn())
    expect(liveTurnReducer(s, { type: 'start', stoppable: false, at: 9 }).liveToolSteps).toEqual([])
  })
  it('marks only the entry with that id and kind', () => {
    const list = [e('1', 'approval'), e('2', 'plan_approval')]
    const next = resolveEntry(list, '1', 'approval', { resolution: 'approved' })
    expect(next[0]).toMatchObject({ resolution: 'approved' })
    expect(next[1]).toBe(list[1])
    expect(resolveEntry(list, '2', 'approval', { resolution: 'x' })[1]).toBe(list[1])
  })
  it('an undo removes the reply and the message before it', () => {
    const list = [e('u1', 'user'), e('a1', 'assistant'), e('u2', 'user'), e('a2', 'assistant')]
    expect(removeUndoneEntries(list, false).map((x) => x.id)).toEqual(['u1', 'a1'])
  })
  it('an undo of a declined message gate removes the card and the message', () => {
    const list = [e('u1', 'user'), e('c1', 'approval', { resolution: 'denied' })]
    expect(removeUndoneEntries(list, false)).toEqual([])
    // a denied staged action is not an exchange
    const staged = [e('u1', 'user'), e('a1', 'assistant'), e('u2', 'user'), e('c1', 'approval', { resolution: 'denied', pendingActionId: 'p' })]
    expect(removeUndoneEntries(staged, false).map((x) => x.id)).toEqual(['u2', 'c1'])
  })
  it('an undo of a waiting approval removes the last approval card only', () => {
    const list = [e('u1', 'user'), e('c1', 'approval'), e('c2', 'approval')]
    expect(removeUndoneEntries(list, true).map((x) => x.id)).toEqual(['u1', 'c1'])
    expect(removeUndoneEntries([e('u', 'user')], true)).toHaveLength(1)
    expect(removeUndoneEntries([e('u', 'user')], false)).toHaveLength(1)
  })
  it('restores text messages only', () => {
    const out = restoredEntries([{ role: 'user', content: 'a' }, { role: 'tool', content: 'x' }, { role: 'assistant', content: 'b' }], (kind, content) => `${kind}:${content}`)
    expect(out).toEqual(['user:a', 'assistant:b'])
  })
  it('decides what a typed message does', () => {
    expect(decideSubmit({ message: 'hi', keyMissing: true, busy: false, steeringEnabled: false })).toBe('need_setup')
    expect(decideSubmit({ message: '', keyMissing: true, busy: false, steeringEnabled: false })).toBe('need_setup')
    expect(decideSubmit({ message: '', keyMissing: false, busy: false, steeringEnabled: false })).toBe('ignore')
    expect(decideSubmit({ message: 'hi', keyMissing: false, busy: true, steeringEnabled: false })).toBe('ignore')
    expect(decideSubmit({ message: 'hi', keyMissing: false, busy: true, steeringEnabled: true })).toBe('queue')
    expect(decideSubmit({ message: 'hi', keyMissing: false, busy: false, steeringEnabled: true })).toBe('send')
  })
  it('splits a command from its arguments', () => {
    expect(splitCommand('  /project  a b ')).toEqual({ command: '/project', args: ['a', 'b'] })
    expect(splitCommand('')).toEqual({ command: '', args: [] })
  })
  it('holds settings while a turn runs and merges them', () => {
    expect(settingsSaveTiming({ turnRunning: false, busy: false })).toBe('apply')
    expect(settingsSaveTiming({ turnRunning: true, busy: false })).toBe('queue')
    expect(settingsSaveTiming({ turnRunning: false, busy: true })).toBe('queue')
    expect(mergeQueuedSettings<{ a: number; b: number }>({ a: 1, b: 1 }, { b: 2 })).toEqual({ a: 1, b: 2 })
    expect(mergeQueuedSettings<{ a: number }>(null, { a: 2 })).toEqual({ a: 2 })
  })
  it('handles a decline by whether it is staged and whether a turn runs', () => {
    expect(declineHandling({ pendingActionId: 'p', turnRunning: true })).toBe('resume')
    expect(declineHandling({ turnRunning: true })).toBe('defer_record')
    expect(declineHandling({ turnRunning: false })).toBe('record')
  })
  it('queues in order and plans the end of a turn', () => {
    expect(enqueueMessage([1], 2)).toEqual([1, 2])
    expect(planTurnEnd({ queuedMessages: ['q'], declines: ['d'], settings: { x: 1 }, steeringEnabled: true })).toEqual({ releaseQueued: ['q'], recordDeclines: ['d'], applySettings: { x: 1 }, drainSteering: true })
    expect(retryFields('m', true, 'p')).toEqual({ retryable: true, retryMessage: 'm', retryApproved: true, retryPendingActionId: 'p' })
  })
  describe('the entry a turn leaves', () => {
    const ctx = { result: { trace: 't', answerClaim: 'c' }, toolSteps: ['s'], memoryInjection: 'm', defaultEscalationReason: 'default' }
    it('a reply carries its notices and tool steps', () => {
      const d = turnEntryFor({ kind: 'reply', text: 'hi', riskLevel: 'LOW', hints: { reviewNotice: 'r' } }, 'msg', ctx)
      expect(d).toMatchObject({ kind: 'assistant', content: 'hi', riskLevel: 'LOW', trace: 't', answerClaim: 'c', toolSteps: ['s'], memoryInjection: 'm', reviewNotice: 'r' })
      expect(turnEntryFor({ kind: 'reply', text: 'hi' }, 'm', { ...ctx, toolSteps: [] })).toMatchObject({ toolSteps: undefined })
      expect(isReplyEntry({ kind: 'reply' })).toBe(true)
      expect(isReplyEntry({ kind: 'approval' })).toBe(false)
    })
    it('the cards keep the message that led to them', () => {
      expect(turnEntryFor({ kind: 'cancelled' }, 'm', ctx)).toEqual({ kind: 'stopped' })
      expect(turnEntryFor({ kind: 'approval', reason: 'r', pendingActionId: 'p' }, 'm', ctx)).toMatchObject({ kind: 'approval', pendingMessage: 'm', pendingActionId: 'p' })
      expect(turnEntryFor({ kind: 'clarification', pendingClarificationId: 'c', questions: [1] }, 'm', ctx)).toMatchObject({ kind: 'clarification', pendingClarificationId: 'c' })
      expect(turnEntryFor({ kind: 'plan_approval', planApprovalId: 'x', planApproval: { tasks: [] } }, 'm', ctx)).toMatchObject({ kind: 'plan_approval', planApprovalId: 'x' })
    })
    it('a plan approval without tasks, and an escalation, become escalations', () => {
      expect(turnEntryFor({ kind: 'plan_approval', planApprovalId: 'x' }, 'm', ctx)).toEqual({ kind: 'escalation', reason: 'default', pendingMessage: 'm' })
      expect(turnEntryFor({ kind: 'plan_approval', planApprovalId: 'x', reason: 'why' }, 'm', ctx)).toMatchObject({ reason: 'why' })
      expect(turnEntryFor({ kind: 'escalation', reason: 'esc' }, 'm', ctx)).toEqual({ kind: 'escalation', reason: 'esc', pendingMessage: 'm' })
    })
  })
})

import { gatherHealthChecks } from './chat-app-state'
describe('health checks', () => {
  it('puts the surface checks before the memory checks and runs only its own surface', async () => {
    const calls: string[] = []
    const ports = { memory: async () => { calls.push('m'); return ['mem'] }, browser: async () => { calls.push('b'); return ['web'] }, desktop: async () => { calls.push('d'); return ['cli'] } }
    expect(await gatherHealthChecks({ isDesktop: false, ...ports })).toEqual(['web', 'mem'])
    expect(await gatherHealthChecks({ isDesktop: true, ...ports })).toEqual(['cli', 'mem'])
    expect(calls).toEqual(['m', 'b', 'm', 'd'])
  })
})
