export const EXPORTER_NAME = 'buildaharness-export'
export const EXPORTER_VERSION = '0.4.0'

/** The frameworks this exporter writes: the three whose generated code calls the node service, and Mastra, which imports the steps. */
export const EXPORT_RUNTIMES = ['langgraph', 'crewai', 'microsoft_agent_framework', 'mastra'] as const
export type ExportRuntime = (typeof EXPORT_RUNTIMES)[number]
/** The runtimes whose code is Python and calls the node service. */
export const SERVICE_RUNTIMES = ['langgraph', 'crewai', 'microsoft_agent_framework'] as const
/** The package versions a Mastra export asks for (the ones the repository's Mastra runner runs against). */
export const MASTRA_DEPENDENCIES = { '@ai-sdk/openai': '^4.0.145', '@mastra/core': '^1.91.0', ai: '^7.1.23', zod: '^4.6.6' } as const
/** Where a Mastra export's steps module is written once bundled (`--bundle`), relative to the flow files. */
export const MASTRA_STEPS_MODULE = '../host/mastra-steps.mjs'
