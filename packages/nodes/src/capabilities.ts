// The capability model (plan 5.3): what a project needs from the place it runs, and which places can run it.
// The vocabulary, the three environments and the reviewed overrides are data (capabilities.json, next to parts.json).
// Pure and browser-safe: no node:* import, no I/O. A design is read as plain data; the catalogue is a list of part descriptions.
import capabilityFile from '../capabilities.json'
import type { PartDescription } from './parts/types'

export type CapabilityId =
  | 'filesystem_read'
  | 'filesystem_write'
  | 'shell'
  | 'mail_transport'
  | 'local_network'
  | 'background'
  | 'node_service'
  | 'model_call'
  | 'web_access'
  | 'secret_store'
  | 'notifications'
  | 'node_host'

export type EnvironmentId = 'browser' | 'local' | 'remote'

/** yes: provided. limited: provided with the stated limits (the project still runs, the limits are shown). no: not provided. */
export type ProvisionLevel = 'yes' | 'limited' | 'no'

export interface CapabilityInfo {
  id: CapabilityId
  name: string
  /** Finishes "Needs ... because": `it reads your files`. */
  because: string
  description: string
}

export interface EnvironmentInfo {
  id: EnvironmentId
  name: string
  /** True for an environment that is designed but not built (the remote runtime). */
  planned: boolean
  summary: string
  evidence: string
  provides: Record<CapabilityId, { level: ProvisionLevel; reason: string }>
}

interface DerivationData {
  portTypes: { type: string; adds: CapabilityId[]; reason: string }[]
  writeLevels: { levels: string[]; ifPortType: string; adds: CapabilityId[]; reason: string }
  networkDefault: { adds: CapabilityId[]; reason: string }
  imports: { import: string; adds: CapabilityId[]; reason: string }[]
}

export interface CapabilityOverride {
  part: string
  add?: CapabilityId[]
  remove?: CapabilityId[]
  reason: string
}

export interface CapabilityData {
  manifestVersion: 1
  capabilities: CapabilityInfo[]
  environments: EnvironmentInfo[]
  derivation: DerivationData
  overrides: CapabilityOverride[]
}

export const capabilityData = capabilityFile as unknown as CapabilityData

/** A capability of a part and why. */
export interface CapabilityReason {
  capability: CapabilityId
  /** Plain words, from the metadata rule or the reviewed override. */
  reason: string
  source: 'metadata' | 'override'
}

const byPart = new Map(capabilityData.overrides.map((o) => [o.part, o]))

/** What one part needs: from its ports, effects and import, then the reviewed override for it (if any). */
export function partCapabilityReasons(part: PartDescription): CapabilityReason[] {
  const found = new Map<CapabilityId, CapabilityReason>()
  const note = (capability: CapabilityId, reason: string, source: 'metadata' | 'override'): void => {
    if (!found.has(capability)) found.set(capability, { capability, reason, source })
  }
  const d = capabilityData.derivation
  const types = new Set(part.ports.map((p) => p.type).filter((t): t is string => typeof t === 'string'))
  for (const rule of d.portTypes) if (types.has(rule.type)) for (const c of rule.adds) note(c, `${part.id} ${rule.reason}`, 'metadata')
  if (types.has(d.writeLevels.ifPortType) && d.writeLevels.levels.includes(part.effects.level)) {
    for (const c of d.writeLevels.adds) note(c, `${part.id} ${d.writeLevels.reason}`, 'metadata')
  }
  if (part.effects.network.length > 0) for (const c of d.networkDefault.adds) note(c, `${part.id} ${d.networkDefault.reason}`, 'metadata')
  for (const rule of d.imports) if (part.implementation.import === rule.import) for (const c of rule.adds) note(c, `${part.id} ${rule.reason}`, 'metadata')
  const override = byPart.get(part.id)
  if (override) {
    for (const c of override.remove ?? []) found.delete(c)
    for (const c of override.add ?? []) found.set(c, { capability: c, reason: override.reason, source: 'override' })
  }
  return [...found.values()]
}

export const partCapabilities = (part: PartDescription): CapabilityId[] => partCapabilityReasons(part).map((r) => r.capability)

/** The loose shape a design is read through; an `AppDesign` fits it. Everything is optional: a design is data a person wrote. */
export type CapabilityDesign = object

export interface RequiredCapability {
  capability: CapabilityId
  /** What in the design asks for it, one line each. */
  because: string[]
}

export interface CapabilityReport {
  /** In vocabulary order. */
  capabilities: CapabilityId[]
  details: RequiredCapability[]
  /** The catalogue parts the design uses, by id. */
  parts: string[]
  /** Things the model cannot see into (hand-written code), so the answer may be incomplete. */
  unchecked: string[]
  /** What the design's exports need to run, apart from the app itself (owner decision 2026-12-16: exports are a separate step and never decide where the app runs). Empty when the design asks for none. */
  exportNeeds: RequiredCapability[]
}

type Rec = Record<string, unknown>
const isRec = (x: unknown): x is Rec => typeof x === 'object' && x !== null && !Array.isArray(x)
const rec = (x: unknown): Rec => (isRec(x) ? x : {})
const entries = (x: unknown): [string, Rec][] => (Array.isArray(x) ? x.map((v, i): [string, Rec] => [String(i), rec(v)]) : Object.entries(rec(x)).map(([k, v]): [string, Rec] => [k, rec(v)]))
const nonEmpty = (x: unknown): boolean => (Array.isArray(x) ? x.length > 0 : isRec(x) && Object.keys(x).length > 0)

/** `parts.file_move@1` -> `parts.file_move` */
const partId = (ref: string): string => ref.replace(/@.*$/, '')

/**
 * What a design needs, as the union of: the capabilities of the catalogue parts its sections use (which part each section uses is
 * written here, in `USES`, and a test checks every id exists), and a few facts only the design has (a secret setting, an approval
 * that runs a command, a folder it reads).
 */
export function requiredCapabilities(design: CapabilityDesign, catalogue: readonly PartDescription[]): CapabilityReport {
  const d = rec(design)
  const catalogueById = new Map(catalogue.map((p) => [p.id, p]))
  const wants = new Map<CapabilityId, string[]>()
  const usedParts = new Set<string>()
  const unchecked: string[] = []
  const want = (capability: CapabilityId, because: string): void => {
    const list = wants.get(capability) ?? []
    if (!list.includes(because)) list.push(because)
    wants.set(capability, list)
  }
  const takePart = (id: string, because: string): void => {
    const part = catalogueById.get(id)
    if (!part) return
    usedParts.add(id)
    for (const r of partCapabilityReasons(part)) want(r.capability, `${because} (${id})`)
  }
  const takePartsFor = (section: string, because: string): void => {
    for (const id of USES[section] ?? []) takePart(id, because)
  }

  const model = rec(d.model)
  const backends = Array.isArray(model.backends) ? (model.backends as unknown[]) : []
  const callsModel = nonEmpty(d.model) || nonEmpty(d.judgements) || nonEmpty(d.judges) || nonEmpty(d.loops)
  if (callsModel) {
    takePartsFor('model', 'it calls a model')
    if (backends.length > 0 && backends.every((b) => b === 'claude-cli')) takePart('parts.claude_cli_node', 'its only model backend is the claude command')
  }
  for (const [name, setting] of entries(d.settings)) if (setting.secret === true) want('secret_store', `setting "${name}" is a secret`)

  for (const [name, port] of entries(d.ports)) {
    if (port.kind === 'folder') {
      takePartsFor('ports.folder', `port "${name}" reads a folder`)
      want('filesystem_read', `port "${name}" reads a folder`)
    } else if (port.kind === 'extractor') {
      want('filesystem_read', `port "${name}" reads ${String(port.format)} files`)
    } else if (port.kind === 'mailbox') {
      takePartsFor('ports.mailbox', `port "${name}" reads a mailbox`)
      if (port.route === 'apple_mail') takePart('parts.mail_local', `port "${name}" reads Apple Mail`)
    }
  }

  for (const [name, decision] of entries(d.decisions)) {
    if (typeof decision.part === 'string') takePart(partId(decision.part), `decision "${name}"`)
    const needs = DECISION_NEEDS[String(decision.operation)]
    if (needs) for (const c of needs) want(c, `decision "${name}" (${String(decision.operation)})`)
    if (MAIL_DECISIONS.has(String(decision.operation))) takePartsFor('decisions.mail', `decision "${name}" changes mail`)
  }

  for (const [name, tool] of entries(d.tools)) {
    if (tool.harness_class === 'network') want('web_access', `tool "${name}" reaches the network`)
    if (nonEmpty(tool.folder)) want('filesystem_read', `tool "${name}" reads a folder`)
    if (isRec(tool.use)) unchecked.push(`tool "${name}" runs hand-written code`)
    if (isRec(rec(tool.stage)) && typeof rec(tool.stage).app === 'string') unchecked.push(`tool "${name}" is held by an approval the app writes itself`)
  }
  for (const section of ['loops', 'memory', 'transcript', 'plans', 'goals', 'harness', 'texts', 'claims', 'ask_and_apply'] as const) {
    if (nonEmpty(d[section])) takePartsFor(section, `the design has ${section}`)
  }
  if (isRec(d.chat_app) && typeof d.chat_app.workspace_setting === 'string') want('filesystem_read', `the chat works in the folder of setting "${d.chat_app.workspace_setting}"`)

  let registeredNodes = false
  for (const [action, def] of entries(d.actions)) {
    for (const [, node] of entries(rec(def.flow).nodes)) {
      if (node.type !== 'registered_node') continue
      registeredNodes = true
      const operation = rec(node.config).operation
      if (typeof operation !== 'string') continue
      for (const part of catalogue) if (part.operations.some((o) => o.export === operation && part.codegen?.some((c) => c.operation === operation))) takePart(part.id, `action "${action}" step ${operation}`)
    }
  }
  if (nonEmpty(d.judgements)) takePartsFor('judgements', 'it judges items with a model')
  if (nonEmpty(d.judges)) takePartsFor('judges', 'it asks fixed questions of a model')
  const exportNeeds: RequiredCapability[] = Array.isArray(d.exports) && d.exports.length > 0 && registeredNodes ? [{ capability: 'node_service', because: ['its exported flows call the node service from their code steps'] }] : []

  for (const [name] of entries(d.custom_actions)) unchecked.push(`action "${name}" is written by hand`)
  if (nonEmpty(d.app_modules)) unchecked.push('app modules are written by hand')
  if (nonEmpty(d.app_steps)) unchecked.push('app steps are written by hand')

  const order = capabilityData.capabilities.map((c) => c.id)
  const capabilities = order.filter((c) => wants.has(c))
  return { capabilities, details: capabilities.map((capability) => ({ capability, because: wants.get(capability) ?? [] })), parts: [...usedParts].sort(), unchecked, exportNeeds }
}

/**
 * Which catalogue parts a design section uses. Reviewed by hand because a design names few parts itself; the nodes test checks each id
 * is in the catalogue. Sections whose parts need nothing special still list them, so a change to a part reaches every design.
 */
export const USES: Record<string, string[]> = {
  model: ['parts.model_client', 'parts.capped_client'],
  'ports.folder': ['parts.documents'],
  'ports.mailbox': ['parts.mail_source', 'parts.mail_sync'],
  'decisions.mail': ['parts.mail_change'],
  loops: ['parts.tool_loop'],
  memory: ['parts.fact_memory'],
  transcript: ['parts.session_store'],
  plans: ['parts.plans', 'parts.plan_approval'],
  goals: ['parts.goal_tree'],
  harness: ['parts.harness_turn'],
  texts: ['parts.text_folder'],
  claims: ['parts.claim_check'],
  ask_and_apply: ['parts.ask_and_apply'],
  judgements: ['parts.judge_batch'],
  judges: ['parts.judge'],
}

/** What a decision's operation needs beyond its part: the part (approval_kinds) serves four operations and cannot say which. */
export const DECISION_NEEDS: Record<string, CapabilityId[]> = {
  move: ['filesystem_read', 'filesystem_write'],
  undo: ['filesystem_read', 'filesystem_write'],
  rename: ['filesystem_read', 'filesystem_write'],
  write: ['filesystem_read', 'filesystem_write'],
  shell: ['shell'],
  email: ['mail_transport'],
}

const MAIL_DECISIONS = new Set(['send', 'organise', 'junk_move', 'restore'])

export type EnvironmentVerdict =
  | { environment: EnvironmentId; planned: boolean; status: 'runs'; notes: string[] }
  | { environment: EnvironmentId; planned: boolean; status: 'needs'; missing: MissingCapability[] }

export interface MissingCapability {
  capability: CapabilityId
  /** `it reads your files` */
  because: string
  /** Why this environment lacks it. */
  reason: string
  /** For the Studio: `Cannot run here because it reads your files: A page cannot open a folder.` */
  message: string
}

/** For each environment: it runs the project (with notes on what is limited), or it lacks these capabilities. */
export function environmentsFor(capabilities: readonly CapabilityId[]): Record<EnvironmentId, EnvironmentVerdict> {
  const info = new Map(capabilityData.capabilities.map((c) => [c.id, c]))
  const out = {} as Record<EnvironmentId, EnvironmentVerdict>
  for (const env of capabilityData.environments) {
    const missing: MissingCapability[] = []
    const notes: string[] = []
    for (const capability of capabilities) {
      const cell = env.provides[capability]
      const name = info.get(capability)?.name ?? capability
      const because = info.get(capability)?.because ?? capability
      if (!cell || cell.level === 'no') missing.push({ capability, because, reason: cell?.reason ?? 'Not provided.', message: `Cannot run in ${env.name} because ${because}: ${cell?.reason ?? 'not provided.'}` })
      else if (cell.level === 'limited') notes.push(`${name}: ${cell.reason}`)
    }
    out[env.id] = missing.length > 0 ? { environment: env.id, planned: env.planned, status: 'needs', missing } : { environment: env.id, planned: env.planned, status: 'runs', notes }
  }
  return out
}

/** One plain sentence for the shell, from the verdicts: where it runs, or what it needs and why. */
export function whereItRuns(verdicts: Record<EnvironmentId, EnvironmentVerdict>, report?: Pick<CapabilityReport, 'unchecked'>): string {
  const unchecked = report && report.unchecked.length > 0 ? ' (the design has hand-written code that was not checked)' : ''
  const browser = verdicts.browser
  if (browser.status === 'runs') return `Runs in your browser${unchecked}`
  const local = verdicts.local
  if (local.status === 'needs') return 'Needs more than the desktop or command-line runtime offers'
  const reasons = browser.missing.map((m) => m.because)
  const list = reasons.length > 1 ? `${reasons.slice(0, -1).join(', ')} and ${reasons[reasons.length - 1]}` : reasons[0]
  const needsService = browser.missing.some((m) => m.capability === 'node_service')
  return `Needs the desktop or command-line runtime${needsService ? ' and the node service' : ''} because ${list}${unchecked}`
}
