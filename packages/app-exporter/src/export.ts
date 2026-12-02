// From a design to the files of an export, in memory. Nothing here touches the disk, so a design that is refused leaves nothing behind.
// The same design and the same exporter version give the same bytes: no clock, no random, no machine paths.
import { createHash } from 'node:crypto'
import { compileSpec } from '@buildaharness/compiler'
import { buildManifest, createRegistry } from '@buildaharness/nodes'
import { validateDesign, validateDesignShape, type AppDesign, type PartCatalogue, type ValidateOptions } from '@buildaharness/flow-spec/design'
import { loadPartCatalogue, withExportSupport } from './catalogue.js'
import { ExportError, type Issue } from './errors.js'
import { lowerAction, type LoweredFlow } from './lower.js'
import { planSteps } from './plan.js'
import { createSteps } from './lib/steps-lib.js'
import { STEPS_LIB_SOURCE } from './lib-source.generated.js'
import { hostFile, readmeFile, stepsFile } from './emit.js'
import { EXPORT_RUNTIMES, EXPORTER_VERSION, type ExportRuntime } from './version.js'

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
    const action = /^actions\.([^.[]+)/.exec(i.path)?.[1]
    if (action !== undefined && all.includes(action)) return selected.has(action)
    const decision = /^decisions\.([^.[]+)/.exec(i.path)?.[1]
    return decision === undefined || decisions.has(decision)
  })
}

export function exportDesign(raw: unknown, options: ExportOptions): ExportResult {
  const runtime = options.runtime
  if (runtime === 'mastra') {
    throw new ExportError('The design cannot be exported:', [{ path: '--runtime', message: 'mastra is not written yet: it imports the steps instead of calling the node service, which needs an option in the compiler that is not built' }])
  }
  if (!isRuntime(runtime)) {
    throw new ExportError('The design cannot be exported:', [{ path: '--runtime', message: `"${runtime}" is not a framework. Choose one of: ${EXPORT_RUNTIMES.join(', ')}` }])
  }

  const catalogue = options.catalogue ?? withExportSupport(loadPartCatalogue())
  // `exportTo` is the validator's name for it; `exportTargets` is the name the design notes use, so both are given.
  const checked = validateDesign(raw, catalogue, { exportTo: [runtime], exportTargets: [runtime] } as ValidateOptions)
  const all = Object.keys(((raw as { actions?: object } | null)?.actions) ?? {})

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
    if (!shaped.ok) throw new ExportError('The design cannot be exported:', checked.issues)
    const kept = forSelection(checked.issues, shaped.design, selected, all)
    if (kept.length) throw new ExportError('The design cannot be exported:', kept)
    d = shaped.design
  }
  const leftOut = all.filter((n) => !selected.has(n))

  const planned = planSteps(d)
  const issues: Issue[] = [...forSelection(planned.issues, d, selected, all)]
  const warnings = [...planned.warnings]
  if (d.exports && !d.exports.includes(runtime)) warnings.push(`The design lists exports ${JSON.stringify(d.exports)}, which does not include ${runtime}.`)

  const flows: LoweredFlow[] = []
  for (const name of all) {
    if (!selected.has(name)) continue
    flows.push(...lowerAction(name, d.actions[name]!, d, planned.steps, issues))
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
  const manifest = JSON.parse(JSON.stringify(buildManifest(registry))) as { nodes: never[] }

  const files: ExportFile[] = []
  const exported: ExportedFlow[] = []
  const compileIssues: Issue[] = []
  for (const f of flows) {
    const at = `actions.${f.action}`
    try {
      const out = compileSpec(f.spec, runtime, manifest as never)
      const bad = out.warnings.filter((w) => !ALLOWED_WARNINGS.some((p) => p.test(w)))
      for (const w of bad) compileIssues.push({ path: at, message: `${f.name}: the compiler warned: ${w}` })
      const stub = STUBS.find((p) => p.test(out.code))
      if (stub) compileIssues.push({ path: at, message: `${f.name}: the compiled code holds a placeholder (${stub.source}); an export has none` })
      for (const w of out.warnings.filter((x) => ALLOWED_WARNINGS.some((p) => p.test(x)))) if (!warnings.includes(`${f.name}: ${w}`)) warnings.push(`${f.name}: ${w}`)
      const file = `${runtime}/${f.name}.py`
      files.push({ path: file, content: out.code.endsWith('\n') ? out.code : `${out.code}\n` })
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
  files.push({ path: 'host/steps.ts', content: stepsFile(planned.steps, id) })
  files.push({ path: 'host/host.ts', content: hostFile() })
  files.push({ path: 'export.json', content: json({ exporter: EXPORTER_VERSION, runtime, app: id, designSha256: designSha, flows: exported, leftOut, warnings }) })
  files.push({ path: 'README.md', content: readmeFile({ design: d, steps: planned.steps, runtime, flows: exported, leftOut, warnings }) })
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return { files, id, runtime, flows: exported, leftOut, warnings }
}
