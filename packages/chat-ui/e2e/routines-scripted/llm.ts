import type { ILLMClient } from '@buildaharness/runtime'

const DRAFT = [
  { op: 'update_routine', name: 'Morning note' },
  { op: 'add_step', id: 's1', step: { type: 'save_note', title: 'Keep a note', noteTitle: 'Good morning' } },
  { op: 'set_schedule', schedule: { rule: { kind: 'daily', time: '07:00', zone: 'UTC' }, missed: 'run_once' } },
]

/** Scripted model calls, told apart by the start of their prompt. The first change call asks a question, the next one drafts. */
export function scriptedLlm(): ILLMClient {
  let drafts = 0
  const reply = (system: string): unknown => {
    if (system.startsWith('You read the newest message')) return { intent: 'draft' }
    if (system.startsWith('You turn a message about a routine'))
      return ++drafts === 1 ? { operations: [], ask: 'At what time?', reply: '' } : { operations: DRAFT, ask: '', reply: '' }
    return 'All right.'
  }
  const answer: ILLMClient['callChatStructured'] = async (messages) => {
    const content = reply(messages.find((m) => m.role === 'system')?.content ?? '')
    return { content: typeof content === 'string' ? content : JSON.stringify(content) }
  }
  return {
    callChatStructured: answer,
    callChatSync: async (m, o) => (await answer(m, [], o)).content,
    callChat: async function* (m: Parameters<ILLMClient['callChatSync']>[0]) { yield (await answer(m, [])).content } as unknown as ILLMClient['callChat'],
  }
}
