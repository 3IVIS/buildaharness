/**
 * The real Plan page (PlanApp) with scripted model calls and real IndexedDB storage, for e2e/planner.spec.ts. Nothing here reaches a model or the
 * network, so no key is needed. Served by vite.plan-scripted.config.ts.
 */
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { resolveConfig } from '@buildaharness/aielia'
import type { ILLMClient } from '@buildaharness/runtime'
import { applyBrowserLayerSettings } from '/src/layer-env'
import { PlanApp } from '/src/planner/PlanApp'
import { createPlanServices, planMemory } from '/src/planner/plan-services'

const DRAFT = [
  { op: 'add_task', id: 't1', title: 'Pack', duration: 3 },
  { op: 'add_task', id: 't2', title: 'Drive', duration: 1 },
  { op: 'add_link', from: 't1', to: 't2' },
]
let drafts = 0

/** The reply for each kind of call, told apart by the start of its prompt. The first draft call asks a question, the next one drafts. */
function reply(system: string): unknown {
  if (system.startsWith('You read the newest message')) return { intent: 'draft', links: [] }
  if (system.includes('what belongs in its record')) return { entries: [] }
  if (system.startsWith('You draft the tasks')) return ++drafts === 1 ? { questions: ['When do you move?'], operations: [], reply: '' } : { questions: [], operations: DRAFT, reply: '' }
  if (system.includes(' independent judgments')) return { riskLevel: 'LOW', riskReason: 'planning' }
  return 'All right.'
}
const answer: ILLMClient['callChatStructured'] = async (messages) => {
  const content = reply(messages.find((m) => m.role === 'system')?.content ?? '')
  return { content: typeof content === 'string' ? content : JSON.stringify(content) }
}
const llm: ILLMClient = {
  callChatStructured: answer,
  callChatSync: async (m, o) => (await answer(m, [], o)).content,
  callChat: async function* (m: Parameters<ILLMClient['callChatSync']>[0]) { yield (await answer(m, [])).content } as unknown as ILLMClient['callChat'],
}

applyBrowserLayerSettings(undefined)
// `?nokey`: the page as it is before a key is added, with somewhere to type one.
const noKey = new URLSearchParams(location.search).has('nokey')
void createPlanServices(resolveConfig({}).config, { memory: planMemory(), ...(noKey ? {} : { llm }), hostName: 'browser' }).then((services) => {
  const connection = noKey ? { value: { provider: 'openrouter' as const, apiKey: '' }, onSave: () => {} } : undefined
  createRoot(document.getElementById('root')!).render(<StrictMode><PlanApp services={services} connection={connection} /></StrictMode>)
})
