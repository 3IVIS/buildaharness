// What the steps of an export are configured with, read from a validated design, and the refusals that are the exporter's own.
import type { AppDesign } from '@buildaharness/flow-spec/design'
import type { EntryProperty, StepsCustom, StepsCustomProperty, StepsDesign, StepsJudgement, StepsMove, StepsPort, StepsReport, StepsUndo } from './lib/steps-lib.js'
import type { Issue } from './errors.js'

/** Used when a judgement does not say; an export needs a limit. Said in the README. */
export const DEFAULT_MAX_TOKENS = 4096

const upperSnake = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/-/g, '_').toUpperCase()
export const kebab = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/_/g, '-').toLowerCase()

export interface StepsPlan {
  steps: StepsDesign
  warnings: string[]
  issues: Issue[]
}

/** The key of the step that writes the report of an action's node. */
export const reportKey = (action: string, node: string): string => `${action}.${node}`

/** The environment variable of a setting: the one the design names, else the app's prefix and the setting's name. */
export function envOf(d: AppDesign, setting: string): string {
  return d.settings[setting]?.env ?? `${d.identity.envPrefix}_${upperSnake(setting)}`
}

/**
 * Refusals for design keys that only the generated project carries, found on the design as written so each names its own path
 * (the section-level refusal says only `tools` or `turn`). `identity.homepage` and `identity.legacy` are not refused: they
 * describe the project, and an export ignores them.
 */
export function refusedKeys(raw: unknown): Issue[] {
  const issues: Issue[] = []
  const d = (raw ?? {}) as { tools?: Record<string, { folder?: unknown } | null>; turn?: Record<string, { guard?: { history?: { action_record?: { notice?: unknown } } } } | null> }
  for (const [name, tool] of Object.entries(d.tools ?? {})) {
    if (tool && typeof tool === 'object' && tool.folder !== undefined) {
      issues.push({ path: `tools.${name}.folder`, message: 'a tool that lists or reads the files of a folder setting is written by the generator for its own project; exports do not carry it. Remove the tool to export, or use the generated project' })
    }
  }
  for (const [name, turn] of Object.entries(d.turn ?? {})) {
    if (turn && typeof turn === 'object' && turn.guard?.history?.action_record?.notice !== undefined) {
      issues.push({ path: `turn.${name}.guard.history.action_record.notice`, message: 'cleaning the reply that is shown to the person is done by the generated chat; exports do not carry it. Remove `notice` to export, or use the generated project' })
    }
  }
  return issues
}

/** Reads the design into the data the steps are configured with. Problems that only exports have are in `issues`. */
export function planSteps(d: AppDesign): StepsPlan {
  const issues: Issue[] = []
  const warnings: string[] = []
  const bad = (path: string, message: string): void => void issues.push({ path, message })

  // sections whose parts no framework supports yet (support: missing): refused with their own message, never dropped
  const unsupported: [string, unknown, string][] = [
    ['loops', d.loops, 'a tool loop (parts.tool_loop, tool_control_plane)'],
    ['memory', d.memory, 'fact memory (parts.fact_memory)'],
    ['plans', d.plans, 'durable plans (parts.plans, plan_approval)'],
    ['goals', d.goals, 'the goal tree (parts.goal_tree)'],
    ['turn', d.turn, 'a turn (parts.turn_sequencer, intent_classifier, reply_audit)'],
    ['commands', d.commands, 'a command table, first run and consent gate (parts.command_table, first_run, provider_setup, consent_gate)'],
  ]
  for (const [name, section, what] of unsupported) {
    if (section !== undefined) bad(name, `${what} is not supported in any framework yet (support: missing), so a design that uses it cannot be exported. Remove \`${name}\` to export, or use the generated project`)
  }

  const ports: Record<string, StepsPort> = {}
  for (const [name, p] of Object.entries(d.ports ?? {})) {
    if (p.kind === 'mailbox') {
      bad(`ports.${name}`, 'a mailbox is read through a mail provider the host supplies (IMAP, Apple Mail); an export has no place for one. Mail apps are not exported')
      continue
    }
    if (p.kind !== 'folder') {
      bad(`ports.${name}`, 'an extractor (Word, PDF) is platform code written by hand for the app; an export has no place for it')
      continue
    }
    ports[name] = {
      rootEnv: envOf(d, p.root_setting),
      extensions: p.extensions,
      maxFileBytes: p.maxFileBytes,
      ...(p.maxFiles !== undefined ? { maxFiles: p.maxFiles } : {}),
      ...(p.maxDepth !== undefined ? { maxDepth: p.maxDepth } : {}),
      ...(p.maxEntriesPerFolder !== undefined ? { maxEntriesPerFolder: p.maxEntriesPerFolder } : {}),
      ...(p.maxChars !== undefined ? { maxChars: p.maxChars } : {}),
      ...(p.maxHtmlChars !== undefined ? { maxHtmlChars: p.maxHtmlChars } : {}),
      ...(p.skipFolders ? { skipFolders: p.skipFolders } : {}),
      ...(p.includeHidden !== undefined ? { includeHidden: p.includeHidden } : {}),
      ...(p.exclude?.length ? { exclude: p.exclude } : {}),
    }
    if (p.extractors?.length) bad(`ports.${name}.extractors`, 'readers for Word and PDF are platform code; an export cannot carry them')
  }

  const judgements: Record<string, StepsJudgement> = {}
  for (const [name, j] of Object.entries(d.judgements ?? {})) {
    const scalar = (p: { type: string; enum?: string[] }, path: string): void => {
      if (p.enum && p.type !== 'string') bad(path, `an enum on a ${p.type} cannot be checked by an export; give the property type "string"`)
    }
    for (const [key, p] of Object.entries(j.entry.properties)) {
      if (p.type === 'array') {
        for (const [k, q] of Object.entries(p.items.properties)) scalar(q, `judgements.${name}.entry.properties.${key}.items.properties.${k}`)
      } else scalar(p, `judgements.${name}.entry.properties.${key}`)
    }
    if (j.max_tokens === undefined) warnings.push(`judgements.${name}.max_tokens is not set: the export limits an answer to ${DEFAULT_MAX_TOKENS} tokens.`)
    judgements[name] = {
      port: j.source.port,
      system: j.system,
      records: j.records,
      listKey: j.list_key,
      idField: j.id_field,
      entry: { properties: j.entry.properties as unknown as Record<string, EntryProperty>, required: j.entry.required ?? [] },
      ...(j.batch_size !== undefined ? { batchSize: j.batch_size } : {}),
      maxTokens: j.max_tokens ?? DEFAULT_MAX_TOKENS,
      ...(j.temperature !== undefined ? { temperature: j.temperature } : {}),
    }
  }

  const decisions: Record<string, StepsMove | StepsUndo> = {}
  for (const [name, dec] of Object.entries(d.decisions ?? {})) {
    if (dec.operation === 'undo') {
      decisions[name] = { operation: 'undo', of: dec.of }
      continue
    }
    if (dec.operation !== 'move') {
      bad(`decisions.${name}`, `the ${dec.operation} decision belongs to a mailbox app; exports do not carry it`)
      continue
    }
    const judgement = Object.entries(judgements).find(([, j]) => j.records === dec.plan.records)?.[0]
    if (!judgement) {
      bad(`decisions.${name}.plan.records`, `no judgement keeps "${dec.plan.records}", so there is nothing to plan the move from`)
      continue
    }
    decisions[name] = {
      operation: 'move',
      port: dec.port,
      records: dec.plan.records,
      judgement,
      fromState: dec.plan.from_state,
      where: dec.plan.where,
      destination: dec.plan.to.slice(0, dec.plan.to.length - '{id}'.length),
      maxMoves: dec.maxMoves,
      retain: dec.retain ?? 20,
      ...(dec.protectedFolders ? { protectedFolders: dec.protectedFolders } : {}),
      fingerprint: dec.fingerprint,
      irreversible: dec.irreversible === true,
      logPrefix: kebab(name),
    }
  }

  // a report file for every step of an action that writes one
  const reports: Record<string, StepsReport> = {}
  const settingOf = (key: string): { env: string; setting: string; default?: string } => {
    const def = d.settings[key]?.default
    return { env: envOf(d, key), setting: key, ...(typeof def === 'string' ? { default: def } : {}) }
  }
  for (const [action, a] of Object.entries(d.actions)) {
    for (const n of a.flow.nodes as unknown as Record<string, any>[]) {
      if (n.type !== 'registered_node' || n.node_id !== 'parts.report_file') continue
      const c = (n.config ?? {}) as Record<string, unknown>
      reports[reportKey(action, String(n.id))] = {
        judgement: String(c.judgement),
        folder: settingOf(String(c.folder_setting)),
        file: settingOf(String(c.file_setting)),
        title: String(c.title),
        ...(c.group_by !== undefined ? { groupBy: String(c.group_by) } : {}),
        ...(c.items_field !== undefined ? { itemsField: String(c.items_field) } : {}),
      }
    }
  }

  // a custom action that names a function of an app module becomes one code step; the module's file is copied into the export
  const custom: Record<string, StepsCustom> = {}
  for (const [name, a] of Object.entries(d.custom_actions ?? {})) {
    const mod = a.fn ? d.app_modules?.[a.fn.module] : undefined
    if (!a.fn || !mod) continue
    const side = (o: typeof a.input): StepsCustom['input'] => ({ properties: structuredClone(o.properties) as unknown as Record<string, StepsCustomProperty>, required: [...(o.required ?? [])] })
    custom[name] = { description: a.description, module: mod.path, export: a.fn.export, effect: a.effect ?? 'irreversible', input: side(a.input), output: side(a.output) }
  }

  // `partial` for every framework the exporter writes, so a flow lowered for one compiles for another from the same manifest.
  const support: StepsDesign['support'] = { langgraph: 'partial', crewai: 'partial', mastra: 'partial', microsoft_agent_framework: 'partial' }

  return {
    steps: { appId: d.identity.id, dataEnv: `${d.identity.envPrefix}_DATA_DIR`, ports, judgements, decisions, ...(Object.keys(reports).length ? { reports } : {}), ...(Object.keys(custom).length ? { custom } : {}), support },
    warnings,
    issues,
  }
}
