// What the steps of an export are configured with, read from a validated design, and the refusals that are the exporter's own.
import type { AppDesign } from '@buildaharness/flow-spec/design'
import type { StepsDesign, StepsJudgement, StepsMove, StepsPort, StepsUndo } from './lib/steps-lib.js'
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

/** The environment variable of a setting: the one the design names, else the app's prefix and the setting's name. */
export function envOf(d: AppDesign, setting: string): string {
  return d.settings[setting]?.env ?? `${d.identity.envPrefix}_${upperSnake(setting)}`
}

/** Reads the design into the data the steps are configured with. Problems that only exports have are in `issues`. */
export function planSteps(d: AppDesign): StepsPlan {
  const issues: Issue[] = []
  const warnings: string[] = []
  const bad = (path: string, message: string): void => void issues.push({ path, message })

  const ports: Record<string, StepsPort> = {}
  for (const [name, p] of Object.entries(d.ports ?? {})) {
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
    // The exports send temperature 0 (the compilers' model call); another value would be dropped without a word.
    if (j.temperature !== undefined && j.temperature !== 0) bad(`judgements.${name}.temperature`, `${j.temperature} cannot be exported: an export asks the model at temperature 0. Set 0, or remove it.`)
    for (const [key, p] of Object.entries(j.entry.properties)) {
      if (p.enum && p.type !== 'string') bad(`judgements.${name}.entry.properties.${key}`, `an enum on a ${p.type} cannot be checked by an export; give the property type "string"`)
    }
    if (j.max_tokens === undefined) warnings.push(`judgements.${name}.max_tokens is not set: the export limits an answer to ${DEFAULT_MAX_TOKENS} tokens.`)
    judgements[name] = {
      port: j.source.port,
      system: j.system,
      records: j.records,
      listKey: j.list_key,
      idField: j.id_field,
      entry: { properties: j.entry.properties, required: j.entry.required ?? [] },
      ...(j.batch_size !== undefined ? { batchSize: j.batch_size } : {}),
      maxTokens: j.max_tokens ?? DEFAULT_MAX_TOKENS,
    }
  }

  const decisions: Record<string, StepsMove | StepsUndo> = {}
  for (const [name, dec] of Object.entries(d.decisions ?? {})) {
    if (dec.operation === 'undo') {
      decisions[name] = { operation: 'undo', of: dec.of }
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

  // `partial` for every framework the exporter writes, so a flow lowered for one compiles for another from the same manifest.
  const support: StepsDesign['support'] = { langgraph: 'partial', crewai: 'partial', mastra: 'partial', microsoft_agent_framework: 'partial' }

  return {
    steps: { appId: d.identity.id, dataEnv: `${d.identity.envPrefix}_DATA_DIR`, ports, judgements, decisions, support },
    warnings,
    issues,
  }
}
