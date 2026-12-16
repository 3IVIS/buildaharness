// The migration registry: older projects are upgraded step by step to the current format version, never partly. The model is the
// shared versioned-format part (runtime `defineFormat`): refuse a newer version, upgrade an older one, never throw on bad data.
import { CURRENT_FORMAT_VERSION, PROJECT_FORMAT, type ProjectFormatDefinition } from './manifest.js'
import { MANIFEST_PATH, newFiles, toText, type ProjectFiles } from './paths.js'

export type MigrateResult =
  | { ok: true; files: ProjectFiles; from: number; to: number; migrated: boolean }
  | { ok: false; code: 'not_json' | 'not_object' | 'no_version' | 'newer' | 'missing_step' | 'step_failed'; reason: string }

/**
 * `files` upgraded to the current format version (project.json then carries it), or why not. The input is not changed.
 * `format` is the registry; tests pass their own with a later version.
 */
export function migrateProject(files: ProjectFiles, format: ProjectFormatDefinition = PROJECT_FORMAT): MigrateResult {
  const raw = files[MANIFEST_PATH]
  const text = raw === undefined ? null : toText(raw)
  if (text === null) return { ok: false, code: 'not_json', reason: 'project.json is missing or is not text.' }
  let manifest: unknown
  try {
    manifest = JSON.parse(text)
  } catch {
    return { ok: false, code: 'not_json', reason: 'project.json is not valid JSON.' }
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return { ok: false, code: 'not_object', reason: 'project.json is not a JSON object.' }
  const version = (manifest as Record<string, unknown>).formatVersion
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) return { ok: false, code: 'no_version', reason: 'project.json has no format version, so it is not a project this app can open.' }
  if (version > format.current) {
    return { ok: false, code: 'newer', reason: `This project was made by a newer version of Build A Harness (project format ${version}; this one reads up to ${format.current}). Update to open it.` }
  }
  let work: ProjectFiles = Object.assign(newFiles(), files)
  for (let v = version; v < format.current; v++) {
    const step = format.steps[v]
    if (!step) return { ok: false, code: 'missing_step', reason: `This project is format ${v}, and this version of Build A Harness has no way to upgrade it.` }
    try {
      work = Object.assign(newFiles(), step(Object.assign(newFiles(), work)))
    } catch (e) {
      return { ok: false, code: 'step_failed', reason: `The project could not be upgraded from format ${v}: ${e instanceof Error ? e.message : String(e)}` }
    }
    const current = toText(work[MANIFEST_PATH] ?? '')
    let next: Record<string, unknown>
    try {
      next = JSON.parse(current ?? '') as Record<string, unknown>
    } catch {
      return { ok: false, code: 'step_failed', reason: `The project could not be upgraded from format ${v}: project.json was left unreadable.` }
    }
    work[MANIFEST_PATH] = JSON.stringify({ ...next, formatVersion: v + 1 }, null, 2) + '\n'
  }
  return { ok: true, files: work, from: version, to: format.current, migrated: version !== format.current }
}

export { CURRENT_FORMAT_VERSION }
