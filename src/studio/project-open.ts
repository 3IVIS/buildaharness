// Opening a .bah in the Studio. The Studio runs the templates it was built with (plan decision, option A): a project whose design is
// one of them runs here, with the provider and the cap the project holds; any other design is read and described (what it does, where
// it can run) and is handed on to the installed runtime. Nothing is compiled in the page.
import { appManifest, readProject, unpackProject, type AppManifest, type ProjectSettingsType } from '@buildaharness/project'
import partsFile from '@buildaharness/nodes/parts.json'
import type { RunTemplate } from '../app-screen/run-controller'

export type OpenResult =
  | { kind: 'template'; template: RunTemplate; settings: ProjectSettingsType; name: string }
  | { kind: 'other'; manifest: AppManifest; name: string; message: string; design: unknown; cases: { name: string; text: string }[] }
  | { kind: 'invalid'; message: string }

/** JSON with every object's keys in order. */
const canonical = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x))
/** The cases by name, as data, so that only a change of substance counts. */
const caseTexts = (cases: readonly { name: string; text: string }[]): unknown => Object.fromEntries(cases.map((c) => { try { return [c.name, JSON.parse(c.text) as unknown] } catch { return [c.name, c.text] } }))

export function openProject(bytes: Uint8Array, templates: readonly RunTemplate[]): OpenResult {
  const unpacked = unpackProject(bytes)
  if (!unpacked.ok) return { kind: 'invalid', message: `This is not a project file: ${unpacked.issues.map((i) => i.message).join('; ')}` }
  const read = readProject(unpacked.files, { catalogue: partsFile as never })
  if (!read.ok) return { kind: 'invalid', message: `This project does not read: ${read.issues.map((i) => `${i.path}: ${i.message}`).join('; ')}` }
  const design = read.project.design
  // The built-in app stands for the file only when the file is that app: an edited copy that kept its id and version is not.
  const match = templates.find((t) => t.manifest.id === design.identity.id && t.manifest.version === design.identity.version
    && (!t.project || (canonical(design) === canonical(t.project.design) && canonical(caseTexts(read.project.cases)) === canonical(caseTexts(t.project.cases ?? [])))))
  const name = read.project.manifest.name
  if (match) return { kind: 'template', template: match, settings: read.project.settings ?? {}, name }
  const manifest = appManifest(design, partsFile as never)
  return {
    kind: 'other',
    manifest,
    name,
    message: `"${name}" is not one of the templates built into this Studio. ${manifest.whereItRuns}. Open it in the design view to read it and run its cases here, or in the installed runtime.`,
    design,
    cases: read.project.cases,
  }
}
