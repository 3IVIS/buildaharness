// Generated from spec/support.json by spec/gen-support.mjs: do not edit by hand.
export type CapabilityLevel = 'full' | 'partial' | 'missing'

export const RUNTIME_CAPABILITIES: Record<string, Record<string, CapabilityLevel>> = {
  langgraph: {
    durable_checkpoint: 'partial',
    human_interrupt: 'full',
    parallel_join: 'full',
    transactional_tool: 'missing',
    streaming_tokens: 'missing',
  },
  crewai: {
    durable_checkpoint: 'partial',
    human_interrupt: 'partial',
    parallel_join: 'partial',
    transactional_tool: 'missing',
    streaming_tokens: 'missing',
  },
  mastra: {
    durable_checkpoint: 'missing',
    human_interrupt: 'full',
    parallel_join: 'full',
    transactional_tool: 'missing',
    streaming_tokens: 'missing',
  },
  microsoft_agent_framework: {
    durable_checkpoint: 'partial',
    human_interrupt: 'full',
    parallel_join: 'full',
    transactional_tool: 'missing',
    streaming_tokens: 'missing',
  },
}
