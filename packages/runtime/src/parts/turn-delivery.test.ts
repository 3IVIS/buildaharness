import { describe, expect, it } from 'vitest'
import { createTurnDelivery, readNextStepContext, type DeliveryCall, type DeliveryOptions, type TurnDeliveryPorts } from './turn-delivery'
import { createRetryBudget } from './turn-guard'
import { CLEAN_AUDIT, type ReplyAudit } from './reply-audit'
import type { TokenUsage } from '../llm-client'

interface R { status: string; reply?: string | null; usage?: TokenUsage; auditNotice?: string; proposerKind?: 'posthoc' | 'flat-oneloop' | 'batch-oneloop'; sources?: { excerpt?: string }[]; nextSteps?: unknown[] }
interface Opt extends DeliveryOptions { sessionId?: string; approved?: boolean }

function make(over: { audit?: ReplyAudit; retry?: R; enabled?: boolean; steps?: boolean } = {}) {
  const log: string[] = []
  const retried: Opt[] = []
  const hooks: string[] = []
  const tokens: string[] = []
  const ports: TurnDeliveryPorts<R, Opt> = {
    sourcesRead: { get: () => ['read_file: a'], note: (s, src) => log.push(`note ${s} ${src?.length ?? 0}`) },
    forgedRecord: { contains: (r) => r.includes('Recorded by'), strip: () => 'stripped', notice: 'forged' },
    replyLoggedEarly: () => false,
    log: (s, k, c) => log.push(`${s}:${k}:${c}`),
    replyLine: (r) => `line ${r.reply}`,
    auditEnabled: () => over.enabled ?? true,
    audit: {
      budget: createRetryBudget(1),
      recorded: () => [],
      commandOutputCount: () => 0,
      run: async (input, onUsage) => { onUsage({ inputTokens: 2, outputTokens: 1 }); log.push(`audit ${input.sessionId} ${input.userMessage} ${input.earlierSourcesRead.join(',')}`); return { ...(over.audit ?? CLEAN_AUDIT) } },
      retryTurn: async (_nudge, options) => { retried.push(options); return over.retry ?? { status: 'ok', reply: 'fixed' } },
    },
    proposerKind: () => 'flat-oneloop',
    nextSteps: { enabled: () => over.steps ?? false, propose: async () => ({ steps: [{ description: 'go', confidence: 'high' }], usage: [{ inputTokens: 5, outputTokens: 5 }] }) },
    recordSpend: async (s, u) => { log.push(`spend ${s} ${u?.inputTokens}`) },
    afterDelivered: (c) => { hooks.push(`after ${c.writesBefore}`) },
    traceEnd: (id, s) => log.push(`end ${id} ${s}`),
  }
  const options: Opt = { onToken: (t) => tokens.push(t), approved: true, pendingActionId: undefined }
  const call: DeliveryCall<Opt> = { sessionId: 's1', userMessage: 'hi', options, writesBefore: 3 }
  return { deliver: createTurnDelivery(ports), call, log, retried, hooks, tokens }
}

describe('createTurnDelivery', () => {
  it('delivers a clean reply: audit usage folded, spend recorded, hook run, turn closed', async () => {
    const t = make()
    const r = await t.deliver({ status: 'ok', reply: 'done' }, t.call)
    expect(r.proposerKind).toBe('flat-oneloop')
    expect(r.usage?.inputTokens).toBe(2)
    expect(t.log).toContain('s1:assistant_reply:line done')
    expect(t.log).toContain('audit s1 hi read_file: a')
    expect(t.log).toContain('spend s1 2')
    expect(t.log.at(-1)).toBe('end s1 ok')
    expect(t.hooks).toEqual(['after 3'])
  })
  it('a flagged reply is corrected once under the options marked as a correction', async () => {
    const t = make({ audit: { ...CLEAN_AUDIT, claimsUnrecordedWork: true } })
    const r = await t.deliver({ status: 'ok', reply: 'I edited it' }, t.call)
    expect(r.reply).toBe('fixed')
    expect(t.retried).toHaveLength(1)
    expect(t.retried[0]).toMatchObject({ auditRetry: true, sessionId: 's1', approved: undefined, pendingActionId: undefined })
    expect(t.tokens).toEqual(['\n\n— Correcting my last answer —\n'])
  })
  it('does not run the audit or the hook when the audit is off or the call resumed by id', async () => {
    const off = make({ enabled: false })
    await off.deliver({ status: 'ok', reply: 'x' }, off.call)
    expect(off.log.some((l) => l.startsWith('audit'))).toBe(false)
    const resumed = make()
    await resumed.deliver({ status: 'ok', reply: 'x' }, { ...resumed.call, options: { ...resumed.call.options, pendingActionId: 'p' } })
    expect(resumed.hooks).toEqual([])
  })
  it('proposes next steps and folds their usage when enabled', async () => {
    const t = make({ steps: true })
    const r = await t.deliver({ status: 'ok', reply: 'done' }, t.call)
    expect(r.nextSteps).toEqual([{ description: 'go', confidence: 'high' }])
    expect(r.usage?.inputTokens).toBe(7)
    expect(t.log).toContain('s1:next_steps:1. go [high]')
  })
  it('strips a forged action record and says so', async () => {
    const t = make({ enabled: false })
    const r = await t.deliver({ status: 'ok', reply: 'Recorded by the system' }, t.call)
    expect(r.reply).toBe('stripped')
    expect(r.auditNotice).toBe('forged')
  })
})

describe('readNextStepContext', () => {
  const graph = { activeThreadId: 't1', threads: [{ id: 't1', status: 'active', successCriteria: 'ship it', tasks: [{ description: 'a', status: 'pending' }] }] }
  it('builds the picture from the transcript and the goal graph, focusing the active thread', async () => {
    const ctx = await readNextStepContext({ transcript: async () => [{ role: 'user', content: 'earlier' }, { role: 'assistant', content: 'ok' }], goalGraph: async () => graph }, 's', { currentUserMessage: 'now', sources: [{ tool: 'read_file', path: 'a' }] })
    expect(ctx.conversation?.length).toBeGreaterThan(0)
    expect(ctx.goals?.[0]).toBeTruthy()
    expect(ctx.stepsThisTurn).toEqual(['read_file a'])
  })
  it('yields an empty picture when a read fails', async () => {
    expect(await readNextStepContext({ transcript: async () => { throw new Error('x') }, goalGraph: async () => null }, 's', {})).toEqual({})
  })
})
