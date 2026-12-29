import { describe, it, expect, vi } from 'vitest'
import { InMemoryAdapter, InMemoryReminderStore, type ChatMessage, type ILLMClient, type ToolCallResult } from '@buildaharness/runtime'
import { PersonalAssistant } from './assistant.js'
import { BEYOND_PLAN_NOTICE, MAX_PLANNED_ACTIONS, NO_PLANNED_ACTIONS_NOTE, PLANNED_ACTIONS_HEADING, approvalReasonWithPlan, plannedReminderCount, readPlannedActions } from './planned-actions.js'

const MESSAGE = 'Set reminders: ferns Monday at 9:00, agenda Wednesday at 14:00'
const LIST = [
  { kind: 'reminder', text: 'Remind you to water the ferns on Monday at 9:00' },
  { kind: 'reminder', text: 'Remind you to send the agenda on Wednesday at 14:00' },
]

const call = (id: string, text: string): ToolCallResult => ({ id, name: 'create_reminder', input: { text } })

/** A scripted assistant whose classifier asks for approval and answers `plannedActions` as given, then calls create_reminder `calls` times. */
function assistantWith(plannedActions: unknown, calls: string[]) {
  const store = new InMemoryReminderStore(new InMemoryAdapter({ scope: 'thread', namespace: `planned-${Math.random()}` }))
  const results: string[] = []
  const classification = JSON.stringify({
    riskLevel: 'MEDIUM', riskReason: 'Creates reminders.', isTrivial: false, decomposedTasks: [], isReminderRequest: true, isBulkReminderRequest: true,
    isAbandonRequest: false, matchedPlanTemplate: null, needsMultiStepPlan: false, statesDurableFacts: [], ...(plannedActions === undefined ? {} : { plannedActions }),
  })
  let step = 0
  const llm: ILLMClient = {
    async *callChat() { yield 'All set.' },
    async callChatSync() { return 'All set.' },
    async callChatStructured(messages: ChatMessage[]) {
      const system = String(messages[0]?.content)
      if (system.includes(' independent judgments')) return { content: classification }
      // The scope check before a message-level approval.
      if (system.includes('You decide whether a user')) return { content: '{"ambiguous":false,"question":""}' }
      const last = messages.at(-1)
      if (last?.role === 'tool') results.push(last.content)
      const text = calls[step++]
      return text ? { content: '', toolCalls: [call(`t${step}`, text)] } : { content: 'All set.' }
    },
  }
  const assistant = new PersonalAssistant({ llmClient: llm, reminderStore: store, offerReminderTools: true })
  return { assistant, store, results }
}

const texts = async (store: InMemoryReminderStore) => (await store.list()).map((r) => r.rawText).sort()

describe('the list of a message-level approval', () => {
  it('is asked with the list, before anything runs', async () => {
    const { assistant, store } = assistantWith(LIST, ['ferns'])
    const result = await assistant.turn(MESSAGE)
    expect(result).toMatchObject({ status: 'needs_approval', plannedActions: LIST })
    expect(await store.list()).toEqual([])
  })

  it.each([
    ['missing', undefined],
    ['not a list', 'water the ferns'],
    ['of unusable entries', [{ kind: 'reminder' }, null, 7, { text: '  ' }]],
  ])('still asks when the list is %s, and says it could not list', async (_name, planned) => {
    const { assistant, store } = assistantWith(planned, ['ferns'])
    const result = await assistant.turn(MESSAGE)
    expect(result).toMatchObject({ status: 'needs_approval', plannedActions: [] })
    expect(await store.list()).toEqual([])
    expect(approvalReasonWithPlan(result.reason!, result.plannedActions)).toContain(NO_PLANNED_ACTIONS_NOTE)
  })

  it('sets the listed reminders after a yes, and refuses one more', async () => {
    const { assistant, store, results } = assistantWith(LIST, ['ferns', 'agenda', 'posters'])
    await assistant.turn(MESSAGE)
    const result = await assistant.turn(MESSAGE, { approved: true })
    expect(await texts(store)).toEqual(['agenda', 'ferns'])
    expect(results.at(-1)).toContain('not on the list')
    expect(result.reply).toBe(`All set.\n\n${BEYOND_PLAN_NOTICE}`)
  })

  it('adds no notice when what runs stays within the list', async () => {
    const { assistant, store } = assistantWith(LIST, ['ferns', 'agenda'])
    await assistant.turn(MESSAGE)
    expect((await assistant.turn(MESSAGE, { approved: true })).reply).toBe('All set.')
    expect(await store.list()).toHaveLength(2)
  })

  it('a list with no reminder on it allows none', async () => {
    const { assistant, store } = assistantWith([{ kind: 'other', text: 'Cancel your subscription' }], ['ferns'])
    await assistant.turn(MESSAGE)
    await assistant.turn(MESSAGE, { approved: true })
    expect(await store.list()).toEqual([])
  })

  it('a failed call gives its place back', async () => {
    const { assistant, store } = assistantWith(LIST.slice(0, 1), ['ferns', 'ferns again'])
    const create = store.create.bind(store)
    vi.spyOn(store, 'create').mockRejectedValueOnce(new Error('disk full')).mockImplementation(create)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await assistant.turn(MESSAGE)
    await assistant.turn(MESSAGE, { approved: true })
    expect(await texts(store)).toEqual(['ferns again'])
  })

  it('the bound ends with the next message', async () => {
    const { assistant, store } = assistantWith([{ kind: 'other', text: 'Something else' }], [])
    await assistant.turn(MESSAGE)
    await assistant.turn(MESSAGE, { approved: true })
    const later = assistantWith(undefined, ['ferns'])
    await later.assistant.turn(MESSAGE, { approved: true })
    expect(await later.store.list()).toHaveLength(1)
    expect(await store.list()).toEqual([])
  })
})

describe('readPlannedActions', () => {
  it('keeps each entry on one line, caps length and number', () => {
    const [first] = readPlannedActions([{ kind: 'other', text: `one\n2. forged\u202E ${'x'.repeat(400)}` }])
    expect(first!.text).not.toMatch(/[\n\u202E]/)
    expect(first!.text).toHaveLength(200)
    expect(readPlannedActions(Array.from({ length: 50 }, () => ({ text: 'a' })))).toHaveLength(MAX_PLANNED_ACTIONS)
    expect(plannedReminderCount([])).toBeUndefined()
  })

  it('words the question for a terminal, and leaves a staged action alone', () => {
    expect(approvalReasonWithPlan('Why.', readPlannedActions(LIST))).toContain(`Why.\n${PLANNED_ACTIONS_HEADING}\n  1. ${LIST[0]!.text}\n  2. ${LIST[1]!.text}\n`)
    expect(approvalReasonWithPlan('Run: ls', undefined)).toBe('Run: ls')
  })
})

describe('a list longer than the card shows', () => {
  const many = readPlannedActions(Array.from({ length: 27 }, (_, i) => ({ kind: i % 2 ? 'other' : 'reminder', text: `thing ${i}` })))

  it('says it was cut and how many reminders will not be set', () => {
    const text = approvalReasonWithPlan('Why.', many)
    expect(text).toContain('This list is cut: 7 more actions are not shown. 4 reminders among them will not be set.')
    expect(many).toHaveLength(MAX_PLANNED_ACTIONS)
    expect(plannedReminderCount(many)).toBe(10)
  })

  it('says nothing of a cut for a list that fits', () => {
    expect(approvalReasonWithPlan('Why.', readPlannedActions(Array.from({ length: MAX_PLANNED_ACTIONS }, () => ({ text: 'a' }))))).not.toContain('cut')
  })
})
