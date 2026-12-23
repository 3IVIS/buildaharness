import { describe, expect, it } from 'vitest'
import { InMemoryAdapter, type ILLMClient } from '@buildaharness/runtime'
import { createPlanStoreService } from './plan-service.js'
import { acceptPlanProposal } from './changes.js'
import { fixPlanIssue, reviewPlan } from './review.js'

const TODAY = '2026-12-23'

async function setup() {
  const service = createPlanStoreService({ memory: new InMemoryAdapter({ scope: 'thread', namespace: `plan-review-${Math.random()}` }) })
  const { id } = await service.create('Move house')
  await service.apply(id, [{ op: 'add_task', id: 't1', title: 'Pack', duration: 2 }, { op: 'add_task', id: 't2', title: 'Move boxes', duration: 1 }], { by: 'person', label: 'setup' })
  const port = { service, planId: () => id, today: () => TODAY }
  const load = async () => (await service.load(id))!
  return { service, id, port, load }
}

function client(...replies: string[]) {
  const asked: string[] = []
  const answer: ILLMClient['callChatStructured'] = async (messages) => {
    expect(messages.find((m) => m.role === 'system')!.content).toContain('You review a project plan')
    asked.push(messages.filter((m) => m.role !== 'system').map((m) => m.content).join('\n'))
    return { content: replies.length > 1 ? replies.shift()! : replies[0]! }
  }
  const llmClient: ILLMClient = {
    callChatStructured: answer,
    callChat: () => { throw new Error('not used') },
    callChatSync: async (m, o) => (await answer(m, [], o)).content,
  }
  return { llmClient, asked }
}

const reply = (...findings: unknown[]) => JSON.stringify({ findings })
const LINK = { itemId: 't2', kind: 'dependency', severity: 'important', reason: 'Boxes are moved after packing.', about: 't1', ops: [{ op: 'add_link', from: 't1', to: 't2' }] }
const VAGUE = { itemId: 't1', kind: 'done_when', severity: 'minor', reason: 'No way to tell when packing is done.' }

describe('judged review', () => {
  it('stores findings as issues, most severe first, with a fix only where the rules allow it', async () => {
    const { port, load } = await setup()
    const bad = { ...VAGUE, ops: [{ op: 'update_task', id: 't99', doneWhen: 'x' }] }
    const out = await reviewPlan({ port, llmClient: client(reply(bad, LINK, { ...VAGUE, itemId: 'nope' })).llmClient })
    expect(out.kind).toBe('reviewed')
    const { issues } = await load()
    expect(issues.map((i) => [i.kind, i.taskIds, i.about, !!i.ops])).toEqual([['dependency', ['t2'], 't1', true], ['done_when', ['t1'], undefined, false]])
  })

  it('does not bring a dismissed finding back, however it is worded, and drops an open one not found again', async () => {
    const { service, id, port, load } = await setup()
    await reviewPlan({ port, llmClient: client(reply(LINK, VAGUE)).llmClient })
    const [link] = (await load()).issues
    await service.applyRecordOp(id, 'dismissIssue', link!.id)
    const second = client(reply({ ...LINK, reason: 'Worded otherwise.' }))
    const out = await reviewPlan({ port, llmClient: second.llmClient })
    if (out.kind !== 'reviewed') throw new Error(out.text)
    expect(out.open).toEqual([])
    expect((await load()).issues).toEqual([{ ...link, dismissed: true }])
    expect(second.asked[0]).toContain('Boxes are moved after packing.')
  })

  it('applies a fix and closes its issue as one undo step', async () => {
    const { service, id, port, load } = await setup()
    await reviewPlan({ port, llmClient: client(reply(LINK)).llmClient })
    const [issue] = (await load()).issues
    const out = await fixPlanIssue(port, issue!.id)
    expect(out.kind).toBe('applied')
    expect((await load()).links).toHaveLength(1)
    expect((await load()).issues).toEqual([])
    await service.undo(id)
    expect((await load()).links).toEqual([])
    expect((await load()).issues).toEqual([issue])
  })

  it('proposes a fix that removes something, and refuses one that no longer fits', async () => {
    const { service, port, load } = await setup()
    await reviewPlan({ port, llmClient: client(reply({ ...VAGUE, ops: [{ op: 'remove_task', id: 't1' }] }, LINK)).llmClient })
    const [link, remove] = (await load()).issues
    const out = await fixPlanIssue(port, remove!.id)
    if (out.kind !== 'proposed') throw new Error(out.kind)
    expect((await load()).tasks).toHaveLength(2)
    await acceptPlanProposal(service, out.proposal, TODAY)
    expect((await load()).tasks).toHaveLength(1)
    expect((await fixPlanIssue(port, link!.id)).kind).toBe('unchanged')
  })

  it('keeps the stored issues when the answer is unreadable or the call is stopped', async () => {
    const { port, load } = await setup()
    await reviewPlan({ port, llmClient: client(reply(VAGUE)).llmClient })
    const before = await load()
    expect((await reviewPlan({ port, llmClient: client('not json').llmClient })).kind).toBe('unchanged')
    const stop = new AbortController()
    stop.abort()
    await expect(reviewPlan({ port, llmClient: client(reply()).llmClient, signal: stop.signal })).rejects.toThrow()
    expect(await load()).toEqual(before)
  })
})
