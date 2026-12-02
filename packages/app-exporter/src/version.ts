export const EXPORTER_NAME = 'buildaharness-export'
export const EXPORTER_VERSION = '0.1.0'

/** The frameworks this exporter writes: the three whose generated code calls the node service. Mastra needs the compiler's import option. */
export const EXPORT_RUNTIMES = ['langgraph', 'crewai', 'microsoft_agent_framework'] as const
export type ExportRuntime = (typeof EXPORT_RUNTIMES)[number]
