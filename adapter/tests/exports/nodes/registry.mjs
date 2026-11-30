// The nodes the export test's service runs: one that keeps state, one that needs approval.
import { createRegistry, defineNode } from '@buildaharness/nodes'
import { z } from 'zod'

const support = { langgraph: 'full', crewai: 'full', mastra: 'full', microsoft_agent_framework: 'full' }
const common = {
  version: 1,
  kind: 'code',
  input: z.object({ name: z.string() }),
  output: z.object({ total: z.number(), message: z.string() }),
  effects: { level: 'reversible', network: [], storage: ['counter'] },
  failure: 'closed',
  budget: { modelCalls: 0, timeMs: 5000 },
  events: [],
  ports: ['storage'],
  support,
}

const run = async ({ name }, { ports }) => {
  const total = Number((await ports.storage.get('total')) ?? 0) + 1
  await ports.storage.set('total', total)
  return { total, message: `COUNTED ${name} ${total}` }
}

export const registry = createRegistry([
  defineNode({ ...common, id: 'test.counter', description: 'counts its runs', approval: 'none', run }),
  defineNode({ ...common, id: 'test.guarded', description: 'counts once approved', approval: 'required', run }),
])

export const manifest = { nodes: registry.list().map(({ spec }) => ({ id: spec.id, version: spec.version, kind: spec.kind, support })) }
