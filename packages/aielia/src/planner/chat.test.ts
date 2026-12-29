import { describe, expect, it } from 'vitest'
import { InMemoryAdapter, type ILLMClient } from '@buildaharness/runtime'
import { PersonalAssistant } from '../assistant.js'
import { buildAssistantOptions, WEB_FEATURES } from '../assistant-options.js'
import type { AssistantConfig } from '../config.js'
import { createScriptedLLMClient } from '../scripted-llm-client.js'
import { buildPlanAssistantOptions, planContextSource, recordPlanMessage, type PlanChatPort } from './chat.js'
import { createPlanStoreService } from './plan-service.js'

const MARK = 'what belongs in its record'
const ONE = JSON.stringify({ entries: [{ list: 'constraints', text: 'The venue can only do 14 May.' }, { list: 'decisions', text: 'Catering is outside.' }] })

async function setup() {
  const memory = new InMemoryAdapter({ scope: 'thread', namespace: `plan-chat-${Math.random()}` })
  const service = createPlanStoreService({ memory })
  const plan = await service.create('Summer party')
  expect((await service.apply(plan.id, [{ op: 'add_task', id: 't1', title: 'Book the venue' }], { by: 'person', label: 'add' })).ok).toBe(true)
  const port: PlanChatPort = { service, planId: () => plan.id, today: () => '2026-05-01' }
  return { memory, service, port, id: plan.id }
}

/** `capture` is what the capture call answers; every system prompt and input seen is kept. */
function client(capture: string | Error) {
  const inner = createScriptedLLMClient({ responses: ['ok'] })
  const seen: string[] = []
  const note = (messages: { role: string; content: string }[]) => void seen.push(messages.find((m) => m.role === 'system')?.content ?? '')
  const llmClient: ILLMClient = {
    callChat: (m, o) => { note(m); return inner.callChat(m, o) },
    callChatSync: (m, o) => { note(m); return inner.callChatSync(m, o) },
    callChatStructured: async (m, t, o) => {
      if (m.some((x) => x.role === 'system' && x.content.includes(MARK))) {
        if (capture instanceof Error) throw capture
        return { content: capture }
      }
      note(m)
      return inner.callChatStructured(m, t, o)
    },
  }
  return { llmClient, seen }
}

const context = (port: PlanChatPort, llmClient: ILLMClient) => planContextSource(port)({ message: 'The venue can only do 14 May, and catering is outside.', llmClient })

describe('planContextSource', () => {
  it('records what the message adds, as one undo step, and shows it with the plan', async () => {
    const { service, port, id } = await setup()
    const text = await context(port, client(ONE).llmClient)
    expect(text).toContain('Book the venue')
    expect(text).toContain('The venue can only do 14 May.')
    expect(text).not.toContain('could not record')
    expect((await service.load(id))!.record.decisions.map((e) => e.text)).toEqual(['Catering is outside.'])
    await service.undo(id)
    const record = (await service.load(id))!.record
    expect([...record.constraints, ...record.decisions]).toEqual([])
  })

  it('replaces the entry the message corrects, and adds when there is no such entry', async () => {
    const { service, port, id } = await setup()
    await service.addRecordEntry(id, 'constraints', 'The venue can only do 7 May.')
    await recordPlanMessage('It is 14 May now.', port, client(JSON.stringify({ entries: [{ list: 'constraints', text: 'The venue can only do 14 May.', replaces: 'c1' }, { list: 'questions', text: 'Who pays?', replaces: 'q9' }] })).llmClient)
    const record = (await service.load(id))!.record
    expect(record.constraints.map((e) => e.text)).toEqual(['The venue can only do 14 May.'])
    expect(record.questions.map((e) => e.text)).toEqual(['Who pays?'])
  })

  it.each([
    ['the call fails', new Error('down')],
    ['the answer is not JSON', 'no idea'],
    ['an entry is unusable', JSON.stringify({ entries: [{ list: 'wishes', text: 'x' }] })],
  ])('says it was not recorded when %s, and still shows the plan', async (_, reply) => {
    const { service, port, id } = await setup()
    const text = await context(port, client(reply).llmClient)
    expect(text).toContain('could not record')
    expect(text).toContain('Book the venue')
    expect((await service.load(id))!.record.constraints).toEqual([])
    expect(await recordPlanMessage('x', port, client(reply).llmClient)).toEqual({ status: 'not_captured' })
  })

  it('says it was not recorded when saving fails', async () => {
    const { port } = await setup()
    const service = { ...port.service, addRecordEntries: async () => ({ ok: false as const, stale: false, reasons: [{ reason: 'disk full' }] }) }
    expect(await context({ ...port, service }, client(ONE).llmClient)).toContain('could not record')
  })
})

describe('buildPlanAssistantOptions', () => {
  const config = { planMode: 'gated' } as AssistantConfig

  it('turns agent plan mode off and supplies the plan, leaving other surfaces as they were', async () => {
    const { memory, port } = await setup()
    const { llmClient } = client(ONE)
    const platform = { llmClient, memory, features: WEB_FEATURES }
    const other = buildAssistantOptions(config, platform)
    const planned = buildPlanAssistantOptions(config, platform, port)
    expect(other.planMode).toBe('gated')
    expect(other.appContext).toBeUndefined()
    expect(planned.planMode).toBe('legacy')
    expect(Object.keys(planned).sort()).toEqual([...new Set([...Object.keys(other), 'appContext', 'toolAllowList', 'webApproval'])].sort())
    expect(config.planMode).toBe('gated')
  })

  it('puts the plan into the system prompt of a turn', async () => {
    const { port } = await setup()
    const { llmClient, seen } = client(ONE)
    await new PersonalAssistant({ llmClient, memory: new InMemoryAdapter({ scope: 'thread', namespace: 'plan-turn' }), appContext: planContextSource(port) }).turn('What is first?', { sessionId: 's' })
    expect(seen.some((s) => s.includes('Book the venue') && s.includes('Catering is outside.'))).toBe(true)
  })
})
