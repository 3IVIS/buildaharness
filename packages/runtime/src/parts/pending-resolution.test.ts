import { describe, expect, it } from 'vitest'
import { loadChainedApproval, resolveBatchConfirmation, resolvePendingActionOnce, type PendingResolutionPorts } from './pending-resolution'

type Rec = { kind: string; id: string; chainedFrom?: string; nextPendingActionId?: string; revertedEntryId?: string }
type App = { kind: string; nextPendingActionId?: string; revertedEntryId?: string }

function setup(over: Partial<PendingResolutionPorts<string, Rec, App, { actions?: string[] }, string, unknown>> = {}, record?: Rec, applied: App = { kind: 'write' }) {
  const log: string[] = []
  const ports: PendingResolutionPorts<string, Rec, App, { actions?: string[] }, string, unknown> = {
    batchState: async () => undefined,
    resolveBatch: async () => 'batch',
    workspace: () => 'ws',
    log: (k, _s, c) => void log.push(`${k}:${c}`),
    takeLoop: async () => undefined,
    restoreLoop: async () => void log.push('restore'),
    loadRecord: async () => record,
    discard: async () => void log.push('discard'),
    appendTranscript: async (_s, _k, m) => void log.push(`t:${m.role}:${m.content}:${JSON.stringify(m.actionRecord)}`),
    earlierActionRan: () => false,
    declineReply: (a) => `declined${a}`,
    chained: async (_s, _w, n) => ({ chained: n }),
    beginRequest: (_s, c) => void log.push(`begin:${c}`),
    apply: async () => ({ applied }),
    receipt: (a) => `did ${a.kind}`,
    explainShell: async () => ({ reply: 'r', transcriptContent: 'tc', rawResult: 'raw' }),
    describe: (a) => a.kind,
    record: (a) => a.kind,
    continueLoop: async () => undefined,
    chain: () => ['a', 'b'],
    done: (reply, usage) => ({ reply, usage }),
    declinedDone: (reply) => ({ reply }),
    reportError: () => void log.push('error'),
    logged: (r) => r,
    ...over,
  }
  return { ports, log }
}
const input = { sessionId: 's', transcriptKey: 'k', pendingActionId: 'p', approved: true, userMessage: 'u' }

describe('pending_resolution', () => {
  it('hands a stored batch confirmation to the batch resolver', async () => {
    const { ports, log } = setup({ batchState: async () => 'state' })
    expect(await resolvePendingActionOnce(ports, input)).toBe('batch')
    expect(log).toEqual(['approval_decision:approved p'])
  })
  it('throws when nothing is configured', async () => {
    const { ports } = setup({ workspace: () => undefined })
    await expect(resolvePendingActionOnce(ports, input)).rejects.toThrow('none of fileTools')
  })
  it('a decline discards, says so, and offers the next of a chain', async () => {
    const { ports, log } = setup({}, { kind: 'write', id: 'p', nextPendingActionId: 'n', chainedFrom: 'x' })
    expect(await resolvePendingActionOnce(ports, { ...input, approved: false })).toEqual({ chained: 'n' })
    expect(log).toEqual(['approval_decision:declined p', 'discard', 'tool_call:write(p) → declined, nothing written or run', 't:assistant:declinedtrue:[]'])
  })
  it('a declined undo records the user line first; a plain decline has no usage key', async () => {
    const { ports, log } = setup({}, { kind: 'revert', id: 'p', revertedEntryId: 'e' })
    const r = await resolvePendingActionOnce(ports, { ...input, approved: false })
    expect(r).toStrictEqual({ reply: 'declinedfalse' })
    expect(log[1]).toBe('t:user:/undo-action e:undefined')
  })
  it('an approved write replies with its receipt and records the action', async () => {
    const { ports, log } = setup({}, { kind: 'write', id: 'p' })
    expect(await resolvePendingActionOnce(ports, input)).toEqual({ reply: 'did write', usage: undefined })
    expect(log).toContain('tool_call:write →\ndid write')
    expect(log.at(-1)).toBe('t:assistant:did write:[]')
  })
  it('puts the paused loop back when the apply fails', async () => {
    const { ports, log } = setup({ takeLoop: async () => ({ actions: ['a'] }), apply: async () => { throw new Error('boom') } }, { kind: 'email', id: 'p' })
    await expect(resolvePendingActionOnce(ports, input)).rejects.toThrow('boom')
    expect(log).toContain('restore')
  })
  it('continues a paused loop to its final answer with the usage so far', async () => {
    const { ports } = setup({
      takeLoop: async () => ({ actions: ['a'] }),
      continueLoop: async (_l, _t, actions, usage) => { usage({ inputTokens: 1, outputTokens: 2 }); return { kind: 'final', content: 'fin', build: (u) => ({ fin: actions, u }) } },
    }, { kind: 'write', id: 'p' })
    expect(await resolvePendingActionOnce(ports, input)).toEqual({ fin: ['a', 'write'], u: { inputTokens: 1, outputTokens: 2, costUsd: undefined } })
  })
  it('summarises a finished chain and keeps a failed resume as the plain reply', async () => {
    const { ports, log } = setup({}, { kind: 'write', id: 'p', chainedFrom: 'x' })
    const r = (await resolvePendingActionOnce(ports, input)) as { reply: string }
    expect(r.reply).toContain('Everything you approved for this request is done')
    const failing = setup({ takeLoop: async () => ({}), continueLoop: async () => { throw new Error('x') }, reportError: () => undefined }, { kind: 'write', id: 'p' })
    expect(await resolvePendingActionOnce(failing.ports, input)).toEqual({ reply: 'did write', usage: undefined })
    expect(log.length).toBeGreaterThan(0)
  })
})

describe('batch resolution', () => {
  const mk = () => {
    const log: string[] = []
    return {
      log,
      ports: {
        discard: async () => void log.push('discard'),
        traceMode: () => void log.push('mode'),
        declineReply: () => 'no',
        appendTranscript: async (_s: string, c: string) => void log.push(`t:${c}`),
        trace: (_st: { sessionId: string }, r: string[] | undefined) => ({ r }),
        resolveRemaining: async (_s: { sessionId: string }, u: (x: { inputTokens: number; outputTokens: number }) => void) => { u({ inputTokens: 1, outputTokens: 1 }); return { resolutions: ['x'], notAttempted: [] } },
        synthesize: async () => 'syn',
        declined: (reply: string, trace: unknown) => ({ reply, trace }),
        approved: (reply: string, usage: unknown, trace: unknown) => ({ reply, usage, trace }),
      },
    }
  }
  it('declines with the probed results only', async () => {
    const { ports, log } = mk()
    expect(await resolveBatchConfirmation(ports, { sessionId: 's' }, false)).toEqual({ reply: 'no', trace: { r: undefined } })
    expect(log).toEqual(['discard', 'mode', 't:no'])
  })
  it('approves by resolving the rest and writing one reply', async () => {
    const { ports } = mk()
    expect(await resolveBatchConfirmation(ports, { sessionId: 's' }, true)).toEqual({ reply: 'syn', usage: { inputTokens: 1, outputTokens: 1, costUsd: undefined }, trace: { r: ['x'] } })
  })
})

describe('loadChainedApproval', () => {
  const mk = (load: (id: string) => Promise<{ next: { id: string; kind: string; path?: string } | undefined; writePreviousContent?: string }>) => {
    const log: string[] = []
    return { log, ports: { load, show: { writeDiff: (_n: unknown, p: string | undefined) => `diff(${p})`, emailBody: (b: string) => b }, log: (_s: string, c: string) => void log.push(c), reportError: () => void log.push('error'), needsApproval: (n: { id: string }, reason: string) => ({ id: n.id, reason }) } }
  }
  it('prompts for the next write with the previous outcome first', async () => {
    const { ports, log } = mk(async () => ({ next: { id: 'n', kind: 'write', path: 'a.txt' }, writePreviousContent: 'old' }))
    const r = await loadChainedApproval(ports as never, 's', 'n', 'Done.')
    expect(r).toEqual({ id: 'n', reason: 'Done.\n\nNext, it also proposes writing to "a.txt":\ndiff(old)' })
    expect(log[0]).toContain('write n:')
  })
  it('stops chaining on a missing record, a load error or a kind never chained', async () => {
    expect(await loadChainedApproval(mk(async () => ({ next: undefined })).ports as never, 's', 'n', 'x')).toBeUndefined()
    const bad = mk(async () => { throw new Error('x') })
    expect(await loadChainedApproval(bad.ports as never, 's', 'n', 'x')).toBeUndefined()
    expect(bad.log).toEqual(['error'])
    expect(await loadChainedApproval(mk(async () => ({ next: { id: 'n', kind: 'revert' } })).ports as never, 's', 'n', 'x')).toBeUndefined()
  })
})
