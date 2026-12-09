// One entry point for compiling a spec: what POST /compile does after resolving prompts. Used by the command line
// (cli.ts) and by anything that compiles in process.
import { compileCrewAI } from './crewai.js'
import { compileLangGraph } from './langgraph.js'
import { compileMaf, type MafToolImpl } from './maf.js'
import { compileMastra } from './mastra.js'
import { checkHarnessNodes, type HarnessOptions } from './harness-service.js'
import shipped from '@buildaharness/nodes/manifest.json' with { type: 'json' }
import { get, repr, str, truthy } from './python.js'
import { SpecError } from './check-shape.js'
import { checkCodeNodes, checkRegisteredNodes, withCatalogue, type CodeNodesImport, type NodeCatalogue } from './registered-nodes.js'
import { RUNTIME_CAPABILITIES } from './support-generated.js'
import type { CompileResult, RawSpec } from './types.js'
import { validateSpec } from './validate.js'

const COMPILERS: Record<string, { name: string; compile: (spec: RawSpec, extraToolImpls?: ExtraToolImpls, options?: HarnessOptions) => CompileResult }> = {
  langgraph: { name: 'LangGraph', compile: (spec, _extra, options) => compileLangGraph(spec, options) },
  crewai: { name: 'CrewAI', compile: (spec, _extra, options) => compileCrewAI(spec, options) },
  mastra: { name: 'Mastra', compile: (spec, _extra, options) => {
    if (checkHarnessNodes(options?.harnessNodes) === 'service') throw new SpecError("harnessNodes 'service' is for the Python targets (langgraph, crewai, microsoft_agent_framework); Mastra runs its harness in TypeScript")
    return compileMastra(spec)
  } },
  microsoft_agent_framework: { name: 'MAF', compile: (spec, extra, options) => compileMaf(spec, extra, options) },
}
export const RUNTIMES = ['langgraph', 'crewai', 'mastra', 'microsoft_agent_framework']

export type ExtraToolImpls = Record<string, MafToolImpl>

export class CompileError extends Error {
  override name = 'CompileError'
  constructor(readonly status: number, detail: string) {
    super(detail)
  }
}

const isObject = (v: unknown): v is Record<string, any> => v !== null && typeof v === 'object' && !Array.isArray(v)

/** The capabilities a spec needs, read only from fields that say so outright. */
export function requiredCapabilities(spec: RawSpec): Set<string> {
  const required = new Set<string>()
  const config: any = truthy((spec as any).flow_config) ? (spec as any).flow_config : {}
  const checkpoint: any = truthy(config.checkpoint) ? config.checkpoint : {}
  if (truthy(checkpoint.enabled)) required.add('durable_checkpoint')
  const streaming: any = truthy(config.streaming) ? config.streaming : {}
  if (truthy(streaming.enabled) && get<string>(streaming, 'mode', 'updates') === 'tokens') required.add('streaming_tokens')
  for (const node of get<any[]>(spec, 'nodes', [])) {
    if (!isObject(node)) continue
    if (node['type'] === 'hitl_breakpoint') required.add('human_interrupt')
    if (node['type'] === 'parallel_join') required.add('parallel_join')
    if (isObject(node['config']) && node['config']['tool_approval'] === 'human') required.add('human_interrupt')
  }
  return required
}

const atLevel = (spec: RawSpec, runtime: string, level: 'partial' | 'missing') =>
  [...requiredCapabilities(spec)].filter((c) => (RUNTIME_CAPABILITIES[runtime]?.[c] ?? 'missing') === level).sort()

/** `code_nodes` of a request: only Mastra can import its code steps. */
function importOption(option: unknown, runtime: string): CodeNodesImport | undefined {
  const imported = checkCodeNodes(option)
  if (imported && runtime !== 'mastra') throw new SpecError(`code_nodes: importing code steps is only exported for mastra, not ${runtime}`)
  return imported
}

/**
 * Code generation alone, for a caller that has already validated the spec: the guards inside each compiler still run.
 * `extraToolImpls` comes from the server's own plugins, never from a spec; only Microsoft Agent Framework uses it.
 */
export function generateCode(spec: unknown, runtime: string, extraToolImpls: ExtraToolImpls = {}, catalogue: NodeCatalogue = shipped, codeNodes?: unknown, options: HarnessOptions = {}): CompileResult {
  const target = Object.prototype.hasOwnProperty.call(COMPILERS, runtime) ? COMPILERS[runtime] : undefined
  if (!target) throw new CompileError(400, `Unknown runtime '${runtime}'. Supported: ${repr(RUNTIMES)}`)
  try {
    const imported = importOption(codeNodes, runtime)
    checkRegisteredNodes(spec as RawSpec, runtime, catalogue, !!imported)
    return withCatalogue(catalogue, () => (imported ? compileMastra(spec as RawSpec, imported) : target.compile(spec as RawSpec, extraToolImpls, options)))
  } catch (error) {
    throw new CompileError(422, error instanceof Error ? error.message : String(error))
  }
}

/** Validates, checks the runtime can do what the spec needs, and compiles. */
export function compileSpec(spec: unknown, requested?: string | null, catalogue: NodeCatalogue = shipped, codeNodes?: unknown, options: HarnessOptions = {}): CompileResult & { runtime: string } {
  validateSpec(spec)
  const hints: any = get(spec, 'runtime_hints', {})
  const runtime = str(requested || get(hints, 'preferred_adapter', 'langgraph')).toLowerCase()
  const target = Object.prototype.hasOwnProperty.call(COMPILERS, runtime) ? COMPILERS[runtime] : undefined
  if (!target) throw new CompileError(400, `Unknown runtime '${runtime}'. Supported: ${repr(RUNTIMES)}`)
  const missing = atLevel(spec, runtime, 'missing')
  if (missing.length) {
    throw new CompileError(
      422,
      `Runtime '${runtime}' does not support capability(ies) ${repr(missing)} required by this spec. See adapter/capability_manifest.py for per-runtime support levels.`,
    )
  }
  const warnings = atLevel(spec, runtime, 'partial').map(
    (c) => `Runtime '${runtime}' only partially supports required capability '${c}' — see capability_manifest.py's RUNTIME_CAPABILITIES for specifics.`,
  )
  try {
    const imported = importOption(codeNodes, runtime)
    checkRegisteredNodes(spec as RawSpec, runtime, catalogue, !!imported)
    const result = withCatalogue(catalogue, () => (imported ? compileMastra(spec as RawSpec, imported) : target.compile(spec, undefined, options)))
    const sequential = ((spec as RawSpec).nodes as Record<string, any>[] | undefined)?.filter((n) => n?.['type'] === 'map_nodes' && n['concurrency'] > 1) ?? []
    for (const n of sequential) warnings.push(`map_nodes '${n['id']}': the export runs one item at a time`)
    return { runtime, code: result.code, warnings: [...warnings, ...result.warnings] }
  } catch (error) {
    throw new CompileError(422, `${target.name} codegen failed: ${error instanceof Error ? error.message : String(error)}`)
  }
}
