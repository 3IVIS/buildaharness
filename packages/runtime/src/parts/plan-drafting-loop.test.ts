import { describe, it, expect } from 'vitest'
import { createPlanDraftingLoop, type DraftablePlan, type PlanDraftingPorts } from './plan-drafting-loop'

type Q = { id: string; question: string; options: { label: string }[] }
type Res = { kind: string; reply?: string | null; id?: string; status?: unknown }

function setup(over: Partial<PlanDraftingPorts<DraftablePlan, Res, Q>> = {}, stored: DraftablePlan | null = null) {
  const kv = new Map<string, unknown>()
  const log: string[] = []
  let plan = stored
  const ports: PlanDraftingPorts<DraftablePlan, Res, Q> = {
    plans: {
      load: async () => plan,
      save: async (_s, p) => { plan = p; log.push('save') },
      createDraft: (t) => ({ templateName: t, successCriteria: '', rationale: '', tasks: [], mode: 'drafting', executingOnPlan: false, updatedAt: '0' }),
      abandon: async () => { log.push('abandon'); plan = null },
    },
    session: {
      appendMessage: async (_s, _k, m) => { log.push(`${m.role}:${m.content}`) },
      planModeActive: async () => true, enterPlanMode: async () => undefined,
      exitPlanMode: async () => { log.push('exit') },
      standingConstraints: async () => [], recordConstraints: async () => undefined, liftConstraints: async () => undefined,
    },
    asks: { get: async (k) => kv.get(k), set: async (k, v) => { kv.set(k, v) }, delete: async (k) => { kv.delete(k) } },
    results: {
      answered: (reply, status) => ({ kind: 'answered', reply, status }),
      staleAsk: () => ({ kind: 'stale' }),
      askAgain: (reason, id) => ({ kind: 'again', reply: reason, id }),
      askStaged: (id) => ({ kind: 'staged', id }),
      noReply: () => ({ kind: 'none' }),
    },
    texts: { couldNotUpdate: 'COULD NOT', alreadyAwaitingApproval: 'AWAITING', stopped: 'STOPPED', graphInvalid: (e) => `BAD ${e.join(';')}` },
    isCancel: (m) => m === 'cancel plan',
    seedFromTemplate: () => ({ tasks: [], successCriteria: 'tmpl' }),
    draft: async () => ({ reply: 'r', tasks: [{ id: 't1', description: 'd', depends_on: [], riskLevel: 'LOW' }], successCriteria: 'sc', rationale: 'ra', readyForApproval: false }),
    verify: async () => ({ kind: 'verified', reviewNotes: ['n'], verifiedAt: 'v' }),
    stageForApproval: async (_s, _k, p) => ({ kind: 'approval', reply: `${p.reviewNotes}` }),
    checkAnswer: () => undefined,
    formatAnswer: (_q, a) => `answer:${a}`,
    batchOf: (q) => [q],
    newId: () => 'id1',
    now: () => 'NOW',
    onPlanUpdated: () => log.push('trace'),
    onAsk: () => log.push('ask'),
    ...over,
  }
  return { loop: createPlanDraftingLoop(ports), log, kv, plan: () => plan }
}

describe('plan drafting loop', () => {
  it('a revision is saved and answered with the draft status', async () => {
    const t = setup()
    const out = await t.loop.draftTurn('s', 'k', 'hello', () => undefined, { templateName: null, grounded: false }) as Res
    expect(out.kind).toBe('answered')
    expect(out.reply).toBe('r')
    expect(t.plan()?.updatedAt).toBe('NOW')
    expect(t.log).toEqual(['save', 'user:hello', 'assistant:r', 'trace'])
  })
  it('a failed first seeded draft falls through and leaves plan mode; an unseeded failure asks to rephrase', async () => {
    const t = setup({ draft: async () => null })
    expect(await t.loop.draftTurn('s', 'k', 'hi', () => undefined, { templateName: null, grounded: false })).toEqual({ fallThrough: true })
    expect(t.log).toEqual(['exit'])
    const u = setup({ draft: async () => null })
    expect(((await u.loop.draftTurn('s', 'k', 'hi', () => undefined)) as Res).reply).toBe('COULD NOT')
  })
  it('a ready draft is verified and staged for approval', async () => {
    const t = setup({ draft: async () => ({ reply: 'r', tasks: [], successCriteria: 'sc', rationale: 'ra', readyForApproval: true }) })
    expect(((await t.loop.draftTurn('s', 'k', 'ok', () => undefined)) as Res)).toEqual({ kind: 'approval', reply: 'n' })
  })
  it('a graph problem is reported and nothing is staged', async () => {
    const t = setup({ draft: async () => ({ reply: 'r', tasks: [], successCriteria: 'sc', rationale: 'ra', readyForApproval: true }), verify: async () => ({ kind: 'graph_invalid', errors: ['cycle'] }) })
    expect(((await t.loop.draftTurn('s', 'k', 'ok', () => undefined)) as Res).reply).toBe('BAD cycle')
  })
  it('cancel discards the draft, drops a staged ask and leaves plan mode', async () => {
    const t = setup({}, { templateName: null, successCriteria: '', tasks: [], mode: 'awaiting_approval', executingOnPlan: false, updatedAt: '0' })
    expect(((await t.loop.draftTurn('s', 'k', 'cancel plan', () => undefined)) as Res).reply).toBe('STOPPED')
    expect(t.log.slice(0, 2)).toEqual(['abandon', 'exit'])
  })
  it('a plan awaiting approval is not drafting input', async () => {
    const t = setup({}, { templateName: null, successCriteria: '', tasks: [], mode: 'awaiting_approval', executingOnPlan: false, updatedAt: '0' })
    expect(((await t.loop.draftTurn('s', 'k', 'more', () => undefined)) as Res).reply).toBe('AWAITING')
  })
  it('a question is staged, resolved by its own session only, and the answer is folded into the next draft', async () => {
    const q: Q = { id: 'q', question: 'which?', options: [{ label: 'a' }] }
    const messages: string[] = []
    let first = true
    const t = setup({ draft: async ({ userMessage }) => { messages.push(userMessage); if (first) { first = false; return { reply: 'r', tasks: [], successCriteria: 's', rationale: 'r', readyForApproval: false, question: q } } return { reply: 'done', tasks: [], successCriteria: 's', rationale: 'r', readyForApproval: false } } })
    expect(await t.loop.draftTurn('s', 'k', 'build it', () => undefined, { templateName: null, grounded: false })).toEqual({ kind: 'staged', id: 'id1' })
    expect(await t.loop.isPendingAsk('id1')).toBe(true)
    expect(await t.loop.resolvePendingAsk('other', 'k', 'id1', 'a', () => undefined)).toEqual({ kind: 'stale' })
    expect((await t.loop.resolvePendingAsk('s', 'k', 'id1', undefined, () => undefined) as Res).kind).toBe('again')
    const done = await t.loop.resolvePendingAsk('s', 'k', 'id1', 'a', () => undefined) as Res
    expect(done.reply).toBe('done')
    expect(messages[1]).toBe('answer:a')
    expect(await t.loop.isPendingAsk('id1')).toBe(false)
  })
  it('an answer that does not fit keeps the question staged', async () => {
    const q: Q = { id: 'q', question: 'which?', options: [] }
    const t = setup({ draft: async () => ({ reply: 'r', tasks: [], successCriteria: 's', rationale: 'r', readyForApproval: false, question: q }), checkAnswer: () => { throw new Error('bad answer') } })
    await t.loop.draftTurn('s', 'k', 'x', () => undefined)
    const out = await t.loop.resolvePendingAsk('s', 'k', 'id1', 'z', () => undefined) as Res
    expect(out).toEqual({ kind: 'again', reply: 'bad answer', id: 'id1' })
    expect(await t.loop.isPendingAsk('id1')).toBe(true)
  })
})
