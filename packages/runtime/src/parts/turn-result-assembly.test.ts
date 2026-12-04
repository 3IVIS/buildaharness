import { describe, expect, it } from 'vitest'
import { assembleEscalatedResult, assemblePausedResult, assembleSuccessResult, assembleTrivialResult, type RunView } from './turn-result-assembly'

function setup() {
  const log: string[] = []
  const ports = {
    exchange: {
      appendMessage: async (_s: string, _k: string, role: 'user' | 'assistant', c: string) => { log.push(`${role}:${c}`) },
      replyReady: (_s: string, r: string) => log.push(`ready:${r}`),
      recordFacts: async () => ({ contradictions: [] as string[] }),
      contradictionNotice: async (_s: string, _l: string[], c: string[]) => (c.length ? 'notice' : undefined),
    },
    planProgress: { save: async (_s: string, p: string, t: string) => { log.push(`save:${p}:${t}`); return { plan: `${p}!`, planStatus: { completionPct: 40 } } }, planUpdated: () => log.push('traced') },
    goalSync: { enabled: false, load: async () => null, empty: () => ({}), save: async () => {}, sync: (r: object) => r, thread: () => undefined, statusOf: () => 'x', addSuggestions: (r: object) => r, threadTasks: () => undefined, failed: () => {} },
    nextPendingTask: (plan: string) => (plan === 'p!' ? { description: 'next' } : undefined),
    publicSources: (s: string[] | undefined) => s?.map((x) => x.toUpperCase()),
    riskState: (raw: { n: number }) => `risk${raw.n}`,
    planStopNote: (plan: string, notes: Record<string, string> | undefined) => ` [stop ${plan} ${Object.keys(notes ?? {}).length}]`,
    alreadyNotAccomplished: (r: string) => r.startsWith('NO'),
    buildAnswerClaim: (i: { contradicted: boolean; grounding: unknown }) => `claim ${i.contradicted} ${String(i.grounding)}`,
    grounding: async (i: { reply: string }) => `g(${i.reply})`,
  }
  return { log, ports }
}
const base = { sessionId: 's', transcriptKey: 'k', userMessage: 'u', draftReply: 'draft', classification: { riskLevel: 'LOW' }, sources: ['a'], batchBudgetTrace: undefined, usageTotal: undefined }
const run = (over: Partial<RunView<string, string, string, { n: number }, { strength: number }, string>> = {}): RunView<string, string, string, { n: number }, { strength: number }, string> => ({ finalResult: 'final', planTasks: 't', goalTasks: ['g'], nodeExecutionOrder: ['n1'], verificationHealth: { strength: 1 }, stepsUsed: 3, evidence: 'ev', controlState: { n: 2 }, escalationReason: 'why', ...over })

describe('assembleTrivialResult', () => {
  it('records the exchange and returns an empty trace', async () => {
    const { log, ports } = setup()
    const r = await assembleTrivialResult(ports as never, base as never)
    expect(log).toEqual(['user:u', 'assistant:draft', 'ready:draft'])
    expect(r).toMatchObject({ status: 'ok', reply: 'draft', stepsUsed: 0, harnessSkipped: true, sources: ['A'] })
    expect(r.trace).toEqual({ nodeExecutionOrder: [], verificationHealth: { strength: 0, feasibility: 0 }, layerActivity: [], batchBudget: undefined })
  })
})

describe('assembleSuccessResult', () => {
  it('appends the stop note and suffix, saves the plan after the exchange, and grounds the final reply', async () => {
    const { log, ports } = setup()
    const r = await assembleSuccessResult(ports as never, { ...base, activePlan: 'p', lastVerification: null, layerActivity: [], taskNotes: { a: 'b' } } as never, run({ replySuffix: '+S' }) as never)
    expect(r.reply).toBe('final [stop p 1]+S')
    expect(log).toEqual(['user:u', 'assistant:final [stop p 1]+S', 'ready:final [stop p 1]+S', 'save:p:t', 'traced'])
    expect(r).toMatchObject({ planStatus: { completionPct: 40 }, answerClaim: 'claim false g(final [stop p 1]+S)', controlState: { riskState: 'risk2', escalationReason: 'why' }, stepsUsed: 3 })
  })
  it('does not add the stop note to a reply that already says it, and keeps the draft when the run has no text', async () => {
    const { ports } = setup()
    const r = await assembleSuccessResult(ports as never, { ...base, activePlan: 'p', lastVerification: null, layerActivity: [] } as never, run({ finalResult: 'NO done' }) as never)
    expect(r.reply).toBe('NO done')
    const d = await assembleSuccessResult(ports as never, { ...base, activePlan: null, lastVerification: null, layerActivity: [] } as never, run({ finalResult: 5 }) as never)
    expect(d.reply).toBe('draft')
    expect(d.planStatus).toBeUndefined()
  })
})

describe('assemblePausedResult', () => {
  it('adds the pacing question to the shown answer and grounds the answer without the note', async () => {
    const { ports } = setup()
    const r = await assemblePausedResult(ports as never, { ...base, activePlan: 'p', lastVerification: null, layerActivity: [] } as never, run() as never)
    expect(r.reply).toBe('final\n\nReady to continue with: next? (reply to proceed)')
    expect(r.pausedNote).toBe('Ready to continue with: next? (reply to proceed)')
    expect(r.answerClaim).toBe('claim false g(final)')
  })
  it('says Paused. with no plan and falls back to the draft when the run has no text', async () => {
    const { ports } = setup()
    const r = await assemblePausedResult(ports as never, { ...base, activePlan: null, lastVerification: null, layerActivity: [] } as never, run({ finalResult: undefined }) as never)
    expect(r.reply).toBe('Paused.')
    expect(r.planStatus).toBeUndefined()
    expect(r.answerClaim).toBe('claim false g(draft)')
  })
})

describe('assembleEscalatedResult', () => {
  it('records only the user message and shows the question with its choices', async () => {
    const log: string[] = []
    const r = await assembleEscalatedResult({ appendUserMessage: async (_s, _k, m) => { log.push(m) }, traceEscalation: (x) => log.push(`trace ${x}`) }, { sessionId: 's', transcriptKey: 'k', userMessage: 'u', blocker: { question: 'Which?', options: ['a', 'b'], missing_info: [], reason: 'r' }, classification: { riskLevel: 'HIGH' } })
    expect(r).toEqual({ status: 'escalated', reply: null, reason: 'Which? (a / b)', riskLevel: 'HIGH', stepsUsed: 0 })
    expect(log).toEqual(['u', 'trace Which? (a / b)'])
  })
})
