// Reading and checking a project from an in-memory map of files. The same code opens a project in the browser and in the installed
// package. Pure: no node:* and no DOM imports. Nothing here throws on a bad project: every problem comes back as an issue with the
// path of the file it is in.
import { FlowSpec } from '@buildaharness/flow-spec'
import { validateDesign, validateDesignShape, type AppDesign, type PartCatalogue } from '@buildaharness/flow-spec/design'
import { parseCase } from '@buildaharness/runtime/testkit'
import { manifestFormat, ProjectSettings, type ProjectManifestType, type ProjectSettingsType } from './manifest.js'
import { migrateProject } from './migrate.js'
import { ALLOWED_PLACES, byteLength, MANIFEST_PATH, pathProblem, placeOf, SETTINGS_PATH, toText, withLimits, type ProjectFiles, type ProjectLimits } from './paths.js'
import { findSecret } from './secrets.js'

export interface ProjectIssue {
  /** The file (or `project` for a problem of the whole), then where in it. */
  path: string
  message: string
}

export interface ReadOptions {
  /** The part descriptions to check the design against (`parts.json`). Without them only the design's shape is checked, and the result says so in `warnings`. */
  catalogue?: PartCatalogue
  limits?: Partial<ProjectLimits>
}

export interface Project {
  manifest: ProjectManifestType
  /** Every file, with the project file upgraded to the current format version. Text files are strings; the rest are as they came. */
  files: ProjectFiles
  designPath: string
  /** The design, as the validator returns it. */
  design: AppDesign
  settings: ProjectSettingsType | null
  /** The paths of the flows, each checked as a FlowSpec. */
  flows: string[]
  /** The case files, as the generator and the case runner are given them: a plain name and the text. */
  cases: { name: string; text: string }[]
  /** The format version the files had before they were upgraded (equal to the current one when nothing was). */
  migratedFrom: number
}

export type ReadResult = { ok: true; project: Project; warnings: ProjectIssue[] } | { ok: false; issues: ProjectIssue[] }

const issue = (path: string, message: string): ProjectIssue => ({ path, message })

function parseJsonFile(path: string, text: string, limits: ProjectLimits, issues: ProjectIssue[]): unknown {
  if (text.length > limits.maxJsonBytes) {
    issues.push(issue(path, `is larger than ${limits.maxJsonBytes} bytes of JSON`))
    return undefined
  }
  try {
    return JSON.parse(text)
  } catch (e) {
    // A very deeply nested file makes the parser run out of stack: the same answer, said plainly.
    issues.push(issue(path, e instanceof RangeError ? 'is nested too deeply' : `is not valid JSON (${e instanceof Error ? e.message.slice(0, 120) : 'unreadable'})`))
    return undefined
  }
}

/** The structural checks that need no parsing: which files, how many, how big, what they are called, and no secret in any of them. */
export function checkFiles(files: ProjectFiles, limitsIn?: Partial<ProjectLimits>): ProjectIssue[] {
  const limits = withLimits(limitsIn)
  const issues: ProjectIssue[] = []
  const paths = Object.keys(files)
  if (paths.length > limits.maxFiles) issues.push(issue('project', `has ${paths.length} files; at most ${limits.maxFiles} are allowed`))
  let total = 0
  const lower = new Map<string, string>()
  for (const path of paths) {
    const problem = pathProblem(path, limits)
    if (problem) {
      issues.push(issue(path, `${problem}`))
      continue
    }
    const key = path.toLowerCase()
    const other = lower.get(key)
    if (other !== undefined) issues.push(issue(path, `has the same name as ${other} apart from capital letters`))
    else lower.set(key, path)
    if (path.toLowerCase().endsWith('.bah')) {
      issues.push(issue(path, 'is a project file inside a project; an archive is never opened inside another'))
      continue
    }
    if (placeOf(path) === null) {
      issues.push(issue(path, `is not a place a project has. A project holds only ${ALLOWED_PLACES}`))
      continue
    }
    const file = files[path]!
    const size = byteLength(file)
    total += size
    if (size > limits.maxFileBytes) {
      issues.push(issue(path, `is ${size} bytes; the most for one file is ${limits.maxFileBytes}`))
      continue
    }
    const text = typeof file === 'string' ? file : size <= limits.maxFileBytes ? toText(file) : null
    if (text !== null) {
      const kind = findSecret(text)
      if (kind) issues.push(issue(path, `contains ${kind}. A project never holds a secret: remove it, and keep keys in the app's own key storage`))
    }
  }
  if (total > limits.maxTotalBytes) issues.push(issue('project', `is ${total} bytes in all; the most is ${limits.maxTotalBytes}`))
  return issues
}

/** Reads, upgrades and checks a project. See `Project`. */
export function readProject(filesIn: ProjectFiles, options: ReadOptions = {}): ReadResult {
  try {
    return readProjectUnsafe(filesIn, options)
  } catch (e) {
    // Nothing a hostile file does may reach the caller as an exception.
    return { ok: false, issues: [issue('project', `could not be read (${e instanceof Error ? e.message.slice(0, 160) : 'unreadable'})`)] }
  }
}

function readProjectUnsafe(filesIn: ProjectFiles, options: ReadOptions): ReadResult {
  const limits = withLimits(options.limits)
  const structural = checkFiles(filesIn, options.limits)
  if (structural.length) return { ok: false, issues: structural }

  if (filesIn[MANIFEST_PATH] === undefined) return { ok: false, issues: [issue(MANIFEST_PATH, 'is missing: a project has a project.json')] }
  const migrated = migrateProject(filesIn)
  if (!migrated.ok) return { ok: false, issues: [issue(MANIFEST_PATH, migrated.reason)] }
  const files = migrated.files

  const issues: ProjectIssue[] = []
  const warnings: ProjectIssue[] = []

  const rawManifest = parseJsonFile(MANIFEST_PATH, toText(files[MANIFEST_PATH]!) ?? '', limits, issues)
  if (issues.length) return { ok: false, issues }
  const read = manifestFormat().read(rawManifest)
  if (!read.ok) return { ok: false, issues: [issue(MANIFEST_PATH, read.reason)] }
  const manifest = read.value

  // Every file that is JSON or text must be text.
  const text = (path: string): string | null => {
    const t = toText(files[path]!)
    if (t === null) issues.push(issue(path, 'is not text (UTF-8)'))
    return t
  }

  // The design: the root.
  const designPaths = Object.keys(files).filter((p) => placeOf(p) === 'design')
  if (designPaths.length === 0) issues.push(issue('design', 'is missing: a project has one design file in design/'))
  else if (designPaths.length > 1) issues.push(issue('design', `has ${designPaths.length} design files; a project has one root`))
  if (designPaths.length === 1 && designPaths[0] !== manifest.design) issues.push(issue(MANIFEST_PATH, `names the design ${manifest.design}, but the design file is ${designPaths[0]}`))
  let design: AppDesign | null = null
  const designPath = manifest.design
  if (files[designPath] !== undefined) {
    const t = text(designPath)
    const raw = t === null ? undefined : parseJsonFile(designPath, t, limits, issues)
    if (raw !== undefined) {
      const result = options.catalogue ? validateDesign(raw, options.catalogue) : validateDesignShape(raw)
      if (!result.ok) for (const i of result.issues) issues.push(issue(designPath, `${i.path}: ${i.message}`.replace(/^: /, '')))
      else design = result.design
      if (!options.catalogue) warnings.push(issue(designPath, 'was checked for its shape only: the parts it uses were not checked (no part descriptions were given)'))
    }
  }

  // Flows: each one a FlowSpec.
  const flows: string[] = []
  for (const path of Object.keys(files).filter((p) => placeOf(p) === 'flow')) {
    flows.push(path)
    const t = text(path)
    const raw = t === null ? undefined : parseJsonFile(path, t, limits, issues)
    if (raw === undefined) continue
    const parsed = FlowSpec.safeParse(raw)
    if (!parsed.success) {
      const first = parsed.error.issues[0]
      issues.push(issue(path, `is not a valid FlowSpec at ${first?.path.join('.') || 'the top level'}: ${first?.message ?? 'unreadable'}`))
    }
  }

  // Cases: the test kit's case format.
  const cases: { name: string; text: string }[] = []
  for (const path of Object.keys(files).filter((p) => placeOf(p) === 'case').sort()) {
    const t = text(path)
    if (t === null) continue
    const raw = parseJsonFile(path, t, limits, issues)
    if (raw === undefined) continue
    try {
      parseCase(raw)
      cases.push({ name: path.slice('cases/'.length), text: t })
    } catch (e) {
      issues.push(issue(path, e instanceof Error ? e.message : 'is not a case'))
    }
  }
  if (design && typeof design.cases === 'string' && cases.length === 0) warnings.push(issue(designPath, 'names a folder of cases, and the project has none'))

  // Settings: a closed list of non-secret values, checked against the design.
  let settings: ProjectSettingsType | null = null
  if (files[SETTINGS_PATH] !== undefined) {
    const t = text(SETTINGS_PATH)
    const raw = t === null ? undefined : parseJsonFile(SETTINGS_PATH, t, limits, issues)
    if (raw !== undefined) {
      const parsed = ProjectSettings.safeParse(raw)
      if (!parsed.success) {
        for (const i of parsed.error.issues.slice(0, 8)) issues.push(issue(SETTINGS_PATH, `${i.path.join('.') || 'the top level'}: ${i.message}`))
      } else {
        settings = parsed.data
        if (design) {
          const featureIds = new Set((design.features ?? []).map((f) => f.id))
          for (const id of Object.keys(settings.features ?? {})) if (!featureIds.has(id)) issues.push(issue(SETTINGS_PATH, `features.${id}: the design has no feature "${id}"`))
          for (const name of Object.keys(settings.values ?? {})) {
            const def = design.settings?.[name]
            if (!def) issues.push(issue(SETTINGS_PATH, `values.${name}: the design has no setting "${name}"`))
            else if (def.secret) issues.push(issue(SETTINGS_PATH, `values.${name}: is a secret setting. A project never holds a secret`))
          }
          if (settings.limits?.spendCapUsd !== undefined && !design.model?.cap_setting) issues.push(issue(SETTINGS_PATH, 'limits.spendCapUsd: the design has no spending cap to set'))
        }
      }
    }
  }

  if (issues.length || !design) return { ok: false, issues: issues.length ? issues : [issue(designPath, 'could not be read')] }
  return { ok: true, project: { manifest, files, designPath, design, settings, flows, cases, migratedFrom: migrated.from }, warnings }
}

/** `{ ok: true, warnings }` or the issues. Does not keep the parsed project. */
export function validateProject(files: ProjectFiles, options: ReadOptions = {}): { ok: true; warnings: ProjectIssue[] } | { ok: false; issues: ProjectIssue[] } {
  const r = readProject(files, options)
  return r.ok ? { ok: true, warnings: r.warnings } : { ok: false, issues: r.issues }
}

/** The issues as lines a person can read. */
export function formatProjectIssues(issues: readonly ProjectIssue[]): string {
  return issues.map((i) => `  ${i.path}: ${i.message}`).join('\n')
}
