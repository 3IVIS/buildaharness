// From a design to the files of an export, in memory. Nothing here touches the disk, so a design that is refused leaves nothing behind.
// The same design and the same exporter version give the same bytes: no clock, no random, no machine paths.
import { createHash } from 'node:crypto'
import { compileSpec } from '@buildaharness/compiler'
import { buildManifest, createRegistry } from '@buildaharness/nodes'
import { validateDesign, validateDesignShape, type AppDesign, type PartCatalogue, type ValidateOptions } from '@buildaharness/flow-spec/design'
import { loadPartCatalogue } from './catalogue.js'
import { ExportError, type Issue } from './errors.js'
import { lowerAction, lowerCustomAction, type LoweredFlow } from './lower.js'
import { planSteps, refusedKeys } from './plan.js'
import { createSteps } from './lib/steps-lib.js'
import { STEPS_LIB_SOURCE } from './lib-source.generated.js'
import { hostFile, modulePath, mastraPackageFile, mastraStepsFile, readmeFile, stepsFile, stepExportName } from './emit.js'
import { EXPORT_RUNTIMES, EXPORTER_VERSION, MASTRA_STEPS_MODULE, type ExportRuntime } from './version.js'

export interface ExportFile {
  /** Relative to the export folder, with `/`. */
  path: string
  content: string
}

export interface ExportOptions {
  runtime: string
  /** Export only these actions. An action left out is named in the README. */
  only?: readonly string[]
  /** The part descriptions to check the design against. Default: the ones shipped in `@buildaharness/nodes`, with this exporter's support laid over them. */
  catalogue?: PartCatalogue
  /**
   * The source of each app module a custom action's `fn` calls, by the module's path in the app project (`src/app/tidy.ts`). The export
   * copies it to host/modules/; a module that is not given is refused. Only that file is copied: it may import packages, not other files of the app.
   */
  modules?: Record<string, string>
}

export interface ExportedFlow {
  name: string
  action: string
  role: 'action' | 'plan' | 'apply'
  /** The compiled code, relative to the export folder. */
  file: string
}

export interface ExportResult {
  files: ExportFile[]
  id: string
  runtime: ExportRuntime
  flows: ExportedFlow[]
  /** Actions of the design that are not in this export (`only`). */
  leftOut: string[]
  warnings: string[]
}

/** Warnings of the compiler that do not mean a placeholder or a lost behaviour. Anything else is refused. */
const ALLOWED_WARNINGS = [/the export runs one item at a time/]
/** What the compilers write where they could not (design 5: an app export treats any stub as an error). */
const STUBS = [/raise NotImplementedError\('Implement /, /is not yet configured in this runtime/, /# stub for unsupported type/, /stub node emitted/, /stub task emitted/]

/** What the compiled Mastra code uses without importing (the repository's runner supplies it; an export imports it). */
const MASTRA_CORE_IMPORT = "import { createStep, createWorkflow } from '@mastra/core/workflows'"
/** The code steps of the manifest: the ones a flow runs as functions. The model node's answer is generated code, not a step. */
const codeStepIds = (manifest: { nodes: { id: string; kind: string }[] }): string[] => manifest.nodes.filter((n) => n.kind === 'code').map((n) => n.id).sort()

const isRuntime = (r: string): r is ExportRuntime => (EXPORT_RUNTIMES as readonly string[]).includes(r)
const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`

/** Keeps the problems that belong to the actions that are exported, and those that belong to no action. */
function forSelection(issues: readonly Issue[], design: AppDesign, selected: ReadonlySet<string>, all: readonly string[]): Issue[] {
  const decisions = new Set<string>()
  for (const name of selected) {
    const d = design.actions[name]?.decision
    if (!d) continue
    decisions.add(d)
    const dec = design.decisions?.[d]
    if (dec?.operation === 'undo') decisions.add(dec.of)
  }
  return issues.filter((i) => {
    const action = /^(?:actions|custom_actions)\.([^.[]+)/.exec(i.path)?.[1]
    if (action !== undefined && all.includes(action)) return selected.has(action)
    const decision = /^decisions\.([^.[]+)/.exec(i.path)?.[1]
    return decision === undefined || decisions.has(decision)
  })
}

export function exportDesign(raw: unknown, options: ExportOptions): ExportResult {
  const runtime = options.runtime
  if (!isRuntime(runtime)) {
    throw new ExportError('The design cannot be exported:', [{ path: '--runtime', message: `"${runtime}" is not a framework. Choose one of: ${EXPORT_RUNTIMES.join(', ')}` }])
  }

  const catalogue = options.catalogue ?? loadPartCatalogue()
  // `exportTo` is the validator's name for it; `exportTargets` is the name the design notes use, so both are given.
  const checked = validateDesign(raw, catalogue, { exportTo: [runtime], exportTargets: [runtime] } as ValidateOptions)
  const own = refusedKeys(raw)
  const rawDesign = (raw ?? {}) as { actions?: object; custom_actions?: Record<string, { fn?: unknown } | null> }
  // an action is a flow of the design or a custom action that names a function; a custom action without one is refused by the validator
  const customNames = Object.entries(rawDesign.custom_actions ?? {}).filter(([, a]) => a && typeof a === 'object' && a.fn !== undefined).map(([n]) => n)
  const all = [...Object.keys(rawDesign.actions ?? {}), ...customNames]

  const only = options.only?.length ? [...new Set(options.only)] : undefined
  if (only) {
    const unknown = only.filter((n) => !all.includes(n))
    if (unknown.length) throw new ExportError('The design cannot be exported:', unknown.map((n) => ({ path: '--only', message: `"${n}" is not an action of the design (actions: ${all.join(', ')})` })))
  }
  const selected = new Set(only ?? all)

  // With `only`, a problem in an action that is left out does not stop the rest; the design is then read without the checks.
  let d: AppDesign
  if (checked.ok) d = checked.design
  else {
    const shaped = validateDesignShape(raw)
    if (!shaped.ok) throw new ExportError('The design cannot be exported:', [...own, ...checked.issues])
    const kept = [...own, ...forSelection(checked.issues, shaped.design, selected, all)]
    if (kept.length) throw new ExportError('The design cannot be exported:', kept)
    d = shaped.design
  }
  const leftOut = all.filter((n) => !selected.has(n))

  const planned = planSteps(d)
  if (planned.steps.custom) {
    // a custom action that is left out brings neither its step nor its module
    const kept = Object.fromEntries(Object.entries(planned.steps.custom).filter(([n]) => selected.has(n)))
    if (Object.keys(kept).length) planned.steps.custom = kept
    else delete planned.steps.custom
  }
  const issues: Issue[] = [...(checked.ok ? own : []), ...forSelection(planned.issues, d, selected, all)]
  const warnings = [...planned.warnings]
  if (d.model?.cap_setting) warnings.push(`There is no spending cap in the export: the app stops at "${d.model.cap_setting}", an exported flow does not.`)
  if (d.exports && !d.exports.includes(runtime)) warnings.push(`The design lists exports ${JSON.stringify(d.exports)}, which does not include ${runtime}.`)

  const flows: LoweredFlow[] = []
  for (const name of all) {
    if (!selected.has(name)) continue
    const custom = d.custom_actions?.[name]
    if (custom?.fn) flows.push(...lowerCustomAction(name, custom, d, planned.steps))
    else flows.push(...lowerAction(name, d.actions[name]!, d, planned.steps, issues))
  }
  // the modules the custom steps call: their source is copied, and a module without one cannot be exported
  const modulesUsed = [...new Set(Object.values(planned.steps.custom ?? {}).map((c) => c.module))]
  for (const path of modulesUsed) {
    if (options.modules?.[path] === undefined) {
      const caller = Object.entries(d.custom_actions ?? {}).find(([n, a]) => a.fn && planned.steps.custom?.[n]?.module === path)?.[0]
      if (caller === undefined || selected.has(caller)) issues.push({ path: `custom_actions.${caller}.fn.module`, message: `the source of ${path} is not given: pass it as \`modules\` ({ "${path}": source }), or run the command line from the app project (it reads the file beside the design)` })
    }
  }
  const seen = new Map<string, string>()
  for (const f of flows) {
    const other = seen.get(f.name)
    if (other) issues.push({ path: `actions.${f.action}`, message: `would be exported as "${f.name}", which "${other}" already is. Rename one action.` })
    seen.set(f.name, f.action)
  }
  if (issues.length) throw new ExportError('The design cannot be exported:', issues)

  // the manifest the compilers read is made by the same steps that run
  const registry = createRegistry(createSteps(planned.steps))
  const manifest = JSON.parse(JSON.stringify(buildManifest(registry))) as { nodes: { id: string; kind: string }[] }

  const files: ExportFile[] = []
  const exported: ExportedFlow[] = []
  const compileIssues: Issue[] = []
  // Mastra imports its code steps from one module; the names the module exports are the ones the compiler would pick, given anyway so they never drift
  const codeNodes = runtime === 'mastra' ? { mode: 'import' as const, module: MASTRA_STEPS_MODULE, exports: Object.fromEntries(codeStepIds(manifest).map((id) => [id, stepExportName(id)])) } : undefined
  if (codeNodes) {
    const names = new Map<string, string>()
    for (const id of codeStepIds(manifest)) {
      const name = stepExportName(id)
      const other = names.get(name)
      if (other) compileIssues.push({ path: 'steps', message: `"${id}" and "${other}" would both be exported from the steps module as ${name}` })
      names.set(name, id)
    }
  }
  const ext = runtime === 'mastra' ? 'mjs' : 'py'
  for (const f of flows) {
    const at = `actions.${f.action}`
    try {
      const out = compileSpec(f.spec, runtime, manifest as never, codeNodes)
      const bad = out.warnings.filter((w) => !ALLOWED_WARNINGS.some((p) => p.test(w)))
      for (const w of bad) compileIssues.push({ path: at, message: `${f.name}: the compiler warned: ${w}` })
      const stub = STUBS.find((p) => p.test(out.code))
      if (stub) compileIssues.push({ path: at, message: `${f.name}: the compiled code holds a placeholder (${stub.source}); an export has none` })
      for (const w of out.warnings.filter((x) => ALLOWED_WARNINGS.some((p) => p.test(x)))) if (!warnings.includes(`${f.name}: ${w}`)) warnings.push(`${f.name}: ${w}`)
      const file = `${runtime}/${f.name}.${ext}`
      const code = runtime === 'mastra' ? `${MASTRA_CORE_IMPORT}\n${out.code}` : out.code
      files.push({ path: file, content: code.endsWith('\n') ? code : `${code}\n` })
      files.push({ path: `flows/${f.name}.flow.json`, content: json(f.spec) })
      exported.push({ name: f.name, action: f.action, role: f.role, file })
    } catch (e) {
      compileIssues.push({ path: at, message: `${f.name}: ${e instanceof Error ? e.message : String(e)}` })
    }
  }
  if (compileIssues.length) throw new ExportError('The design cannot be exported:', compileIssues)

  const id = d.identity.id
  const designText = json(raw)
  const designSha = createHash('sha256').update(designText).digest('hex')
  files.push({ path: `design/${id}.app.json`, content: designText })
  files.push({ path: 'manifest.json', content: json(manifest) })
  files.push({ path: 'host/steps-lib.ts', content: STEPS_LIB_SOURCE })
  for (const path of modulesUsed) if (options.modules?.[path] !== undefined) files.push({ path: `host/${modulePath(path)}`, content: options.modules[path]! })
  files.push({ path: 'host/steps.ts', content: stepsFile(planned.steps, id) })
  if (runtime === 'mastra') {
    files.push({ path: 'host/mastra-steps.ts', content: mastraStepsFile(codeStepIds(manifest).map((id) => ({ id, name: stepExportName(id) }))) })
    files.push({ path: 'package.json', content: mastraPackageFile(id) })
  } else files.push({ path: 'host/host.ts', content: hostFile() })
  files.push({ path: 'export.json', content: json({ exporter: EXPORTER_VERSION, runtime, app: id, designSha256: designSha, flows: exported, leftOut, warnings }) })
  files.push({ path: 'README.md', content: readmeFile({ design: d, steps: planned.steps, runtime, flows: exported, leftOut, warnings }) })
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return { files, id, runtime, flows: exported, leftOut, warnings }
}
