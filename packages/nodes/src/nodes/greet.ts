// The smallest node there is. It stands as the example in flows/greet.flow.json and keeps the manifest non-empty until
// the first real nodes arrive.
import { z } from 'zod'
import { defineNode } from '../node'

export const greet = defineNode({
  id: 'example.greet',
  version: 1,
  description: 'Greets someone by name.',
  kind: 'code',
  input: z.object({ name: z.string() }),
  output: z.object({ message: z.string() }),
  config: z.object({ greeting: z.string().default('Hello') }),
  effects: { level: 'none', network: [], storage: [] },
  approval: 'none',
  failure: 'closed',
  budget: { modelCalls: 0, timeMs: 1000 },
  events: ['progress'],
  ports: [],
  support: { langgraph: 'missing', crewai: 'missing', mastra: 'missing', microsoft_agent_framework: 'missing' },
  async run({ name }, { config, emit }) {
    emit('progress', `greeting ${name}`)
    return { message: `${config.greeting}, ${name}!` }
  },
})
