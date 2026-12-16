// What a shell needs to know about an app design without running it: the actions it offers (and what each takes), the settings it
// asks for, the folders it reads, which model backends it allows, and where it can run and why. Pure: no node:* and no DOM imports,
// and nothing is matched against words: every field comes from the design's structure and the capability model.
import { environmentsFor, requiredCapabilities, whereItRuns } from '@buildaharness/nodes'
import type { CapabilityId, CapabilityReport, EnvironmentId, EnvironmentVerdict, PartDescription } from '@buildaharness/nodes'

type Rec = Record<string, unknown>
const rec = (x: unknown): Rec => (typeof x === 'object' && x !== null && !Array.isArray(x) ? (x as Rec) : {})
const str = (x: unknown): string | undefined => (typeof x === 'string' ? x : undefined)

export interface AppManifestAction {
  name: string
  description: string
  /** The decision this action stages for a person to approve, when it has one. */
  decision?: string
  /** How a run of it may be stopped. */
  stop?: string
}

export interface AppManifestSetting {
  key: string
  type: string
  help?: string
  default?: unknown
  choices?: string[]
  /** A secret is asked for, held for the session, and never written to a project. */
  secret: boolean
  /** What the shell shows it as: the folder the documents go to, the model key, the backend, the spending cap, or a plain value. */
  role: 'folder' | 'model_key' | 'model_backend' | 'spend_cap' | 'plain'
}

export interface AppManifestFolder {
  name: string
  /** The setting that holds its path. In a browser the shell fills it; the person uploads documents instead of naming a folder. */
  setting: string
  extensions: string[]
  maxFileBytes?: number
  maxFiles?: number
}

export interface AppManifest {
  id: string
  name: string
  version: string
  actions: AppManifestAction[]
  settings: AppManifestSetting[]
  folders: AppManifestFolder[]
  model?: { backends: string[]; backendSetting: string; keySetting: string; capSetting?: string }
  /** What the app needs to run, with the reason for each. */
  capabilities: CapabilityId[]
  because: Record<string, string[]>
  /** What its exports need, apart from the app (they never decide where the app runs). */
  exportNeeds: CapabilityId[]
  /** Hand-written parts of the design the capability model cannot see into. */
  unchecked: string[]
  /** Per environment: runs (with notes on what is limited), or what is missing and why. */
  environments: Record<EnvironmentId, EnvironmentVerdict>
  /** One plain sentence for the shell. */
  whereItRuns: string
}

/** The part descriptions: the list, or the catalogue object `parts.json` holds (`{ parts }`). */
export type PartsInput = readonly PartDescription[] | { parts: readonly unknown[] }

export function appManifest(design: unknown, catalogue: PartsInput): AppManifest {
  const d = rec(design)
  const identity = rec(d.identity)
  const model = rec(d.model)
  const ports = rec(d.ports)
  const folderSettings = new Set(Object.values(ports).map((p) => str(rec(p).root_setting)).filter((s): s is string => s !== undefined))
  const report: CapabilityReport = requiredCapabilities(design as object, (Array.isArray(catalogue) ? catalogue : (catalogue as { parts: readonly PartDescription[] }).parts) as readonly PartDescription[])

  const actions = Object.entries(rec(d.actions)).map(([name, a]): AppManifestAction => {
    const def = rec(a)
    return { name, description: str(def.description) ?? '', ...(str(def.decision) ? { decision: str(def.decision) } : {}), ...(str(def.stop) ? { stop: str(def.stop) } : {}) }
  })

  const settings = Object.entries(rec(d.settings)).map(([key, s]): AppManifestSetting => {
    const def = rec(s)
    const role: AppManifestSetting['role'] = folderSettings.has(key) ? 'folder' : key === model.key_setting ? 'model_key' : key === model.backend_setting ? 'model_backend' : key === model.cap_setting ? 'spend_cap' : 'plain'
    return {
      key,
      type: str(def.type) ?? 'string',
      ...(str(def.help) ? { help: str(def.help) } : {}),
      ...(def.default !== undefined ? { default: def.default } : {}),
      ...(Array.isArray(def.choices) ? { choices: def.choices.filter((c): c is string => typeof c === 'string') } : {}),
      secret: def.secret === true,
      role,
    }
  })

  const folders = Object.entries(ports)
    .map(([name, p]) => ({ name, def: rec(p) }))
    .filter(({ def }) => def.kind === 'folder')
    .map(({ name, def }): AppManifestFolder => ({
      name,
      setting: str(def.root_setting) ?? '',
      extensions: Array.isArray(def.extensions) ? def.extensions.filter((e): e is string => typeof e === 'string') : [],
      ...(typeof def.maxFileBytes === 'number' ? { maxFileBytes: def.maxFileBytes } : {}),
      ...(typeof def.maxFiles === 'number' ? { maxFiles: def.maxFiles } : {}),
    }))

  const environments = environmentsFor(report.capabilities)
  return {
    id: str(identity.id) ?? '',
    name: str(identity.name) ?? '',
    version: str(identity.version) ?? '',
    actions,
    settings,
    folders,
    ...(Array.isArray(model.backends) && str(model.backend_setting) && str(model.key_setting)
      ? { model: { backends: model.backends.filter((b): b is string => typeof b === 'string'), backendSetting: str(model.backend_setting)!, keySetting: str(model.key_setting)!, ...(str(model.cap_setting) ? { capSetting: str(model.cap_setting) } : {}) } }
      : {}),
    capabilities: report.capabilities,
    because: Object.fromEntries(report.details.map((x) => [x.capability, x.because])),
    exportNeeds: report.exportNeeds.map((x) => x.capability),
    unchecked: report.unchecked,
    environments,
    whereItRuns: whereItRuns(environments, report),
  }
}
