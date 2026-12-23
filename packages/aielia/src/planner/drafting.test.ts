import { describe, expect, it } from 'vitest'
import { InMemoryAdapter, type ILLMClient } from '@buildaharness/runtime'
import { acceptPlanProposal } from './changes.js'
import { runPlanChatTurn, type PlanChatPort } from './chat.js'
import { draftPlanByMessage, type PlanDraftOutcome } from './drafting.js'
import { createPlanStoreService } from './plan-service.js'

const INTENT = 'their project planning assistant'
const RECORD = 'what belongs in its record'
const DRAFT = 'You draft the tasks of a project plan'

async function setup(tasks = false) {
  const memory = new InMemoryAdapter({ scope: 'thread', namespace: `plan-draft-${Math.random()}` })
  const service = createPlanStoreService({ memory })
  const { id } = await service.create('Summer party')
  if (tasks) {
    await service.apply(id, [
      { op: 'add_task', id: 't1', title: 'Venue', duration: 2 },
      { op: 'add_task', id: 't2', title: 'Invites', duration: 1 },
    ], { by: 'person', label: 'start' })
  }
  const port: PlanChatPort = { service, planId: () => id, today: () => '2026-05-01' }
  const load = async () => (await service.load(id))!
  return { service, port, load }
}

/** Draft calls take the answers in turn, the last one repeating; their inputs are kept. */
function client(...drafts: { questions?: string[]; operations?: unknown[]; reply?: string }[]) {
  const asked: string[] = []
  let intents = 0
  const answer: ILLMClient['callChatStructured'] = async (messages) => {
    const system = messages.find((m) => m.role === 'system')?.content ?? ''
    if (system.includes(INTENT)) {
      intents += 1
      return { content: '{"intent":"draft","links":[]}' }
    }
    if (system.includes(RECORD)) return { content: '{"entries":[]}' }
    expect(system).toContain(DRAFT)
    asked.push(messages.filter((m) => m.role !== 'system').map((m) => m.content).join('\n'))
    const next = drafts.length > 1 ? drafts.shift()! : drafts[0]!
    return { content: JSON.stringify({ questions: [], operations: [], reply: '', ...next }) }
  }
  const llmClient: ILLMClient = {
    callChatStructured: answer,
    callChat: () => { throw new Error('not used') },
    callChatSync: async (m, o) => (await answer(m, [], o)).content,
  }
  return { llmClient, asked, intents: () => intents }
}

const TREE = [
  { op: 'add_task', id: 't10', title: 'Prepare' },
  { op: 'add_task', id: 't11', parentId: 't10', title: 'Book the hall', duration: 2 },
  { op: 'add_task', id: 't12', parentId: 't10', title: 'Order food', duration: 1 },
  { op: 'add_link', from: 't11', to: 't12', reason: 'the date is needed' },
]

const proposalOf = (out: { kind: string }) => {
  const o = out as PlanDraftOutcome
  if (o.kind !== 'proposed') throw new Error(`not proposed: ${JSON.stringify(out)}`)
  return o.proposal
}

describe('drafting', () => {
  it('asks at most three questions, then proposes a tree from the answer without another intent call', async () => {
    const { service, port, load } = await setup()
    const c = client({ questions: ['Goal?', 'By when?', 'Done already?', 'Budget?'] }, { questions: ['More?'], operations: TREE })
    const first = await runPlanChatTurn({ message: 'A summer party for the club.', mode: 'auto', port, llmClient: c.llmClient })
    if (first.kind !== 'questions') throw new Error(first.kind)
    expect(first.pending.questions).toEqual(['Goal?', 'By when?', 'Done already?'])
    expect((await load()).tasks).toEqual([])

    const second = await runPlanChatTurn({ message: 'Food and music, by June.', mode: 'auto', pendingDraft: first.pending, port, llmClient: c.llmClient })
    const proposal = proposalOf(second)
    expect(c.intents()).toBe(1)
    expect(c.asked[1]).toContain('A summer party for the club.')
    expect(c.asked[1]).toContain('Food and music, by June.')
    expect(proposal.preview.reasons).toContain('suggest')
    expect((await load()).tasks).toEqual([])

    await acceptPlanProposal(service, proposal, '2026-05-01')
    const plan = await load()
    expect(plan.tasks.map((t) => t.origin)).toEqual(['model', 'model', 'model'])
    expect(plan.tasks.find((t) => t.id === 't11')).toMatchObject({ duration: 2, durationGuess: true })
    expect(plan.links[0]).toMatchObject({ origin: 'proposed' })

    // Confirming the same number by hand ends the guess.
    await service.apply(plan.id, [{ op: 'update_task', id: 't11', duration: 2 }], { by: 'person', label: 'confirm' })
    expect((await load()).tasks.find((t) => t.id === 't11')!.durationGuess).toBeUndefined()
  })

  it('a waiting draft is left alone in "Just answer"', async () => {
    const { port } = await setup()
    const c = client({})
    const pendingDraft = { planId: port.planId(), request: 'A party.', questions: ['By when?'] }
    const out = await runPlanChatTurn({ message: 'What is a milestone?', mode: 'answer', pendingDraft, port, llmClient: c.llmClient })
    expect(out.kind).toBe('answer')
    expect(c.asked).toEqual([])
  })

  it('breaks a task down under it, sending a task put elsewhere back once', async () => {
    const { service, port, load } = await setup(true)
    const c = client(
      { operations: [{ op: 'add_task', id: 't3', title: 'Visit', duration: 1 }] },
      { operations: [{ op: 'add_task', id: 't3', parentId: 't1', title: 'Visit', duration: 1 }] },
    )
    const out = await draftPlanByMessage({ message: 'Break down the venue.', taskId: 't1', port, llmClient: c.llmClient })
    expect(c.asked).toHaveLength(2)
    expect(c.asked[1]).toContain('every new task goes under task t1')
    await acceptPlanProposal(service, proposalOf(out), '2026-05-01')
    expect((await load()).tasks.find((t) => t.id === 't3')).toMatchObject({ parentId: 't1', origin: 'model' })
  })

  it('a draft cannot change what is there', async () => {
    for (const op of [
      { op: 'remove_task', id: 't2' },
      { op: 'update_task', id: 't2', title: 'Other' },
      { op: 'add_link', from: 't1', to: 't2' },
      { op: 'update_plan', title: 'Other' },
      { op: 'set_calendar', workingDays: [1] },
    ]) {
      const { port, load } = await setup(true)
      const before = await load()
      const out = await draftPlanByMessage({ message: 'Draft.', port, llmClient: client({ operations: [op] }).llmClient })
      expect(out.kind, op.op).toBe('unchanged')
      expect(await load()).toEqual(before)
    }
  })

  it('a task that is gone and an empty draft change nothing', async () => {
    const { port } = await setup(true)
    const c = client({ reply: 'Nothing to add.' })
    expect((await draftPlanByMessage({ message: 'x', taskId: 't9', port, llmClient: c.llmClient })).kind).toBe('unchanged')
    expect(c.asked).toEqual([])
    expect(await draftPlanByMessage({ message: 'x', port, llmClient: c.llmClient })).toEqual({ kind: 'reply', text: 'Nothing to add.' })
  })
})
