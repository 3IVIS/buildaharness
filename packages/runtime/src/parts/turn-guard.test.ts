import { describe, expect, it } from 'vitest'
import { admitTurn, attemptCorrection, createRetryBudget, mayRetry, sumUsage, TurnGuard } from './turn-guard'
import { gateLlmClient, TurnAbortedError } from '../stop'
import type { ILLMClient } from '../llm-client'

const never = <T>(): Promise<T> => new Promise<T>(() => undefined)

describe('admitTurn', () => {
  it('lets an exempt turn start without asking the check', async () => {
    let asked = 0
    expect(await admitTurn({ exempt: true, check: async () => { asked++; return { allowed: false, reason: 'no' } } })).toEqual({ allowed: true })
    expect(asked).toBe(0)
  })
  it('hands back the refusal and its reason of a turn that is checked', async () => {
    expect(await admitTurn({ exempt: false, check: async () => ({ allowed: false, reason: 'ceiling' }) })).toEqual({ allowed: false, reason: 'ceiling' })
    expect(await admitTurn({ exempt: false, check: async () => ({ allowed: true }) })).toEqual({ allowed: true })
  })
})

describe('TurnGuard', () => {
  it('returns what the body returns and disarms the gate', async () => {
    const guard = new TurnGuard(5)
    const stop = new AbortController()
    const out = await guard.run(stop.signal, async (start) => {
      expect(guard.gate.signal).toBe(stop.signal)
      return start(async () => 'answer')
    }, { onStopped: () => 'stopped' })
    expect(out).toBe('answer')
    expect(guard.gate.signal).toBeUndefined()
  })
  it('ends at once with the stopped result when the signal fires while the work runs', async () => {
    const guard = new TurnGuard(5)
    const stop = new AbortController()
    const out = await guard.run(stop.signal, (start) => { const p = start(() => never<string>()); stop.abort(); return p }, { onStopped: () => 'stopped' })
    expect(out).toBe('stopped')
  })
  it('does not start the work when the signal has already fired', async () => {
    const guard = new TurnGuard(5)
    const stop = new AbortController()
    stop.abort()
    let started = false
    const out = await guard.run(stop.signal, (start) => start(async () => { started = true; return 'x' }), { onStopped: () => 'stopped' })
    expect(out).toBe('stopped')
    expect(started).toBe(false)
    expect(guard.gate.signal).toBeUndefined()
  })
  it('keeps the gate armed for a stopped turn until its work has ended, so its model calls are refused', async () => {
    const guard = new TurnGuard(5)
    const stop = new AbortController()
    let release!: () => void
    const late = new Promise<void>((r) => { release = r })
    await guard.run(stop.signal, (start) => { const p = start(() => late.then(() => "late")); stop.abort(); return p }, { onStopped: () => 'stopped' })
    expect(guard.gate.signal).toBe(stop.signal)
    const client: ILLMClient = { callChat: async function* () { yield 'x' }, callChatSync: async () => 'x', callChatStructured: async () => ({ content: '', toolCalls: [] }) }
    await expect(gateLlmClient(client, guard.gate).callChatSync([])).rejects.toBeInstanceOf(TurnAbortedError)
    release()
    await late
    await new Promise((r) => setTimeout(r, 0))
    expect(guard.gate.signal).toBeUndefined()
  })
  it('makes the next turn wait for the stopped work, at most the grace', async () => {
    const guard = new TurnGuard(30)
    const stop = new AbortController()
    await guard.run(stop.signal, (start) => { const p = start(() => never<string>()); stop.abort(); return p }, { onStopped: () => 'stopped' })
    const began = Date.now()
    await guard.run(undefined, (start) => start(async () => 'next'), { onStopped: () => 'stopped' })
    expect(Date.now() - began).toBeGreaterThanOrEqual(25)
  })
  it('treats a TurnAbortedError thrown outside the work (a gated call after the reply) as a stop', async () => {
    const guard = new TurnGuard(5)
    const out = await guard.run(new AbortController().signal, async (start) => { await start(async () => 1); throw new TurnAbortedError() }, { onStopped: () => 'stopped' })
    expect(out).toBe('stopped')
  })
  it('reports any other error and rethrows it unchanged, disarming the gate', async () => {
    const guard = new TurnGuard(5)
    const boom = new Error('down')
    const seen: unknown[] = []
    await expect(guard.run(new AbortController().signal, (start) => start(async () => { throw boom }), { onStopped: () => 'stopped', onError: (e) => seen.push(e) })).rejects.toBe(boom)
    expect(seen).toEqual([boom])
    expect(guard.gate.signal).toBeUndefined()
  })
  it('runs a turn with no signal straight through', async () => {
    const guard = new TurnGuard(5)
    expect(await guard.run(undefined, (start) => start(async () => 'a'), { onStopped: () => 'stopped' })).toBe('a')
  })
})

describe('retry budget', () => {
  it('counts tries down and starts over on reset', () => {
    const budget = createRetryBudget(2)
    budget.take()
    expect(budget.remaining()).toBe(1)
    budget.take()
    budget.take()
    expect(budget.remaining()).toBe(-1)
    budget.reset()
    expect(budget.remaining()).toBe(2)
  })
  it('lets a first reply retry for any finding and a correction only for the findings that ask for another try, never past the budget', () => {
    expect(mayRetry({ isCorrection: false, retryAgain: false, remaining: 2 })).toBe(true)
    expect(mayRetry({ isCorrection: true, retryAgain: false, remaining: 1 })).toBe(false)
    expect(mayRetry({ isCorrection: true, retryAgain: true, remaining: 1 })).toBe(true)
    expect(mayRetry({ isCorrection: true, retryAgain: true, remaining: 0 })).toBe(false)
    expect(mayRetry({ isCorrection: false, retryAgain: false, remaining: 0 })).toBe(false)
  })
})

describe('attemptCorrection', () => {
  it('returns an accepted result', async () => {
    expect(await attemptCorrection(async () => 'ok', (r) => r === 'ok', { onThrew: () => { throw new Error('no') }, onUnfinished: () => { throw new Error('no') } })).toBe('ok')
  })
  it('swallows a throw and reports it', async () => {
    const seen: unknown[] = []
    expect(await attemptCorrection(async () => { throw new Error('down') }, () => true, { onThrew: (e) => seen.push((e as Error).message), onUnfinished: () => undefined })).toBeUndefined()
    expect(seen).toEqual(['down'])
  })
  it('reports a result that is not accepted and returns nothing', async () => {
    const seen: string[] = []
    expect(await attemptCorrection(async () => 'escalated', (r) => r === 'ok', { onThrew: () => undefined, onUnfinished: (r) => seen.push(r) })).toBeUndefined()
    expect(seen).toEqual(['escalated'])
  })
})

describe('sumUsage', () => {
  it('adds records, skipping missing ones, with cost and cached tokens only once reported', () => {
    expect(sumUsage([undefined, undefined])).toBeUndefined()
    expect(sumUsage([{ inputTokens: 1, outputTokens: 2 }, undefined, { inputTokens: 3, outputTokens: 4, costUsd: 0.5 }, { inputTokens: 1, outputTokens: 1, cachedInputTokens: 7 }])).toEqual({ inputTokens: 5, outputTokens: 7, costUsd: 0.5, cachedInputTokens: 7 })
    expect(sumUsage([{ inputTokens: 1, outputTokens: 2 }])).toEqual({ inputTokens: 1, outputTokens: 2, costUsd: undefined, cachedInputTokens: undefined })
  })
})

describe('turn entry and log line', () => {
  it('classifies the kinds of entry', async () => {
    const { classifyTurnEntry } = await import('./turn-guard')
    expect(classifyTurnEntry({})).toEqual({ isGateRetry: false, isNewMessage: true, startsMessage: true })
    expect(classifyTurnEntry({ approved: true })).toEqual({ isGateRetry: true, isNewMessage: false, startsMessage: false })
    expect(classifyTurnEntry({ approved: true, pendingClarificationId: 'c' })).toEqual({ isGateRetry: false, isNewMessage: true, startsMessage: true })
    expect(classifyTurnEntry({ pendingActionId: 'a', approved: true })).toEqual({ isGateRetry: false, isNewMessage: false, startsMessage: false })
    expect(classifyTurnEntry({ auditRetry: true })).toEqual({ isGateRetry: false, isNewMessage: false, startsMessage: false })
  })
  it('joins notices, notes the cache and adds usage', async () => {
    const { appendNotice, cacheNote, replyLogLine, foldUsage } = await import('./turn-guard')
    expect(appendNotice(undefined, 'a')).toBe('a')
    expect(appendNotice('a', 'b')).toBe('a\nb')
    expect(cacheNote({ inputTokens: 10, outputTokens: 1 })).toBe('')
    expect(replyLogLine({ status: 'ok', riskLevel: 'LOW', usage: { inputTokens: 10, outputTokens: 1, cachedInputTokens: 4 }, text: 'hi' })).toBe('[ok] (LOW) [cached: 4/10 input tokens] hi')
    expect(replyLogLine({ status: 'ok', text: 'hi' })).toBe('[ok] hi')
    expect(foldUsage(undefined, [])).toBeUndefined()
    expect(foldUsage(undefined, [{ inputTokens: 1, outputTokens: 2 }, { inputTokens: 3, outputTokens: 4, costUsd: 1 }])).toEqual({ inputTokens: 4, outputTokens: 6, costUsd: 1, cachedInputTokens: undefined })
  })
})
