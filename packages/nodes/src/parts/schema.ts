// Short forms for the JSON schemas and the descriptions.
import type { AdapterName, SupportLevel } from '@buildaharness/flow-spec/editor'
import type { Effects } from '../contract'
import type { JsonSchema } from '../registry'
import type { PartCodeInput, PartDescription, PartPort } from './types'

export const str: JsonSchema = { type: 'string' }
export const num: JsonSchema = { type: 'number' }
export const bool: JsonSchema = { type: 'boolean' }
export const anything: JsonSchema = {}
export const oneOf = (...values: string[]): JsonSchema => ({ type: 'string', enum: values })
export const list = (items: JsonSchema): JsonSchema => ({ type: 'array', items })
export const obj = (properties: Record<string, JsonSchema> = {}, required: string[] = []): JsonSchema => ({
  type: 'object',
  properties,
  ...(required.length ? { required } : {}),
})

export const code = (name: string, description: string, type?: string): PartCodeInput => ({ name, description, required: true, ...(type ? { type } : {}) })
export const optional = (name: string, description: string, type?: string): PartCodeInput => ({ ...code(name, description, type), required: false })
export const port = (name: string, type: string | undefined, description: string, extra: Partial<PartPort> = {}): PartPort => ({ name, type, description, required: true, ...extra })

export const NO_EFFECTS: Effects = { level: 'none', network: [], storage: [] }
export const effects = (level: Effects['level'], storage: string[] = [], network: string[] = []): Effects => ({ level, network, storage })

// A shared part is `missing` in every framework until a test runs it there. A part that gains one says so with `exported()` (or by hand)
// and names the test in supportCases.
const UNSUPPORTED: Record<AdapterName, SupportLevel> = {
  langgraph: 'missing',
  crewai: 'missing',
  mastra: 'missing',
  microsoft_agent_framework: 'missing',
}

type Defaulted = 'version' | 'support' | 'ports' | 'modelCalls' | 'effects' | 'approval'
export type PartInput = Omit<PartDescription, Defaulted> & Partial<Pick<PartDescription, Defaulted>>

/** The cases of the app exporter: the part runs in the real framework inside an exported app design. Never `supported`: the export asks the model at temperature 0, CrewAI sends no token limit, Mastra has no decisions. */
export const EXPORT_CASES = { langgraph: 'adapter/tests/test_export_app_design.py', crewai: 'adapter/tests/test_export_app_design.py', mastra: 'adapter/tests/test_export_app_design_mastra.py', microsoft_agent_framework: 'adapter/tests/test_export_app_design.py' } as const
export const exported = (): Pick<PartDescription, 'support' | 'supportCases'> => ({
  support: { ...UNSUPPORTED, langgraph: 'partial', crewai: 'partial', mastra: 'partial', microsoft_agent_framework: 'partial' },
  supportCases: { ...EXPORT_CASES },
})

export const part = (p: PartInput): PartDescription => ({
  version: 1,
  ports: [],
  modelCalls: '0',
  effects: NO_EFFECTS,
  approval: 'none',
  support: { ...UNSUPPORTED },
  ...p,
})

const README = 'packages/runtime/src/parts/README.md'
export const note = (heading: string) => ({ file: README, heading })
export const NODE_NOTE = { file: 'packages/app-node/README.md' }

export const RUNTIME = '@buildaharness/runtime'
export const WEB = '@buildaharness/runtime/web'
export const APP_NODE = '@buildaharness/app-node'

export const never = (description = 'No failure of its own.') => ({ behaviour: 'never' as const, description, statuses: [], throws: [] })
export const closed = (description: string, throws: string[] = [], statuses: string[] = []) => ({ behaviour: 'closed' as const, description, statuses, throws })
export const reports = (description: string, statuses: string[], throws: string[] = []) => ({ behaviour: 'reports' as const, description, statuses, throws })
