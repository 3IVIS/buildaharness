/**
 * Pure edits of the chat-assistant sections of a design: `loops`, `memory`, `plans`, `goals`, `turn`, `commands`, and the mail
 * decisions (`send`, `organise`, `junk_move`, `restore`). design-state.ts calls `applySectionAction` and `explainSectionRefusal`
 * for the actions it does not know. No React, no DOM. A refused action changes nothing and says why in words for a person.
 * The checks here are the ones that make an edit impossible to write down (a missing name, a value out of range); whether
 * the whole design hangs together stays the validator's job and is shown beside the section.
 */
import type { Draft, DesignState, Json } from './design-state'

type Obj = { [key: string]: Json }
const isObject = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const IDENT = /^[a-z][a-zA-Z0-9_]*$/
const PROVIDER_ID = /^[a-z][a-z0-9-]*$/
const COMMAND_NAME = /^\/[a-z][a-z0-9-]*( [a-z][a-z0-9-]*)*$/
const ALIAS = /^\/[a-z][a-z0-9-]*$/
const SURFACE = /^[a-z][a-z0-9]*$/

export const WRITE_MODES = ['auto', 'staged', 'user_only'] as const
export const OUT_OF_STEPS = ['summarize', 'escalate'] as const
export const MAIL_DECISION_OPERATIONS = ['send', 'organise', 'junk_move', 'restore'] as const
export type MailDecisionOperation = (typeof MAIL_DECISION_OPERATIONS)[number]
export const BUILTIN_STAGES = ['classify', 'memory', 'plans', 'goals', 'audit'] as const

export type LoopField = 'description' | 'system' | 'max_steps' | 'on_out_of_steps' | 'gate' | 'pause'
export type MemoryField = 'store' | 'write_mode' | 'write_mode_feature' | 'write_gate' | 'audit_log' | 'budget_chars' | 'digest' | 'reviewer' | 'reviewer_every'
export type PlansField = 'store' | 'feature' | 'max_tasks'
export type GoalsField = 'store' | 'feature'
export type TurnField = 'description' | 'classifier' | 'classifier_system' | 'classifier_intents' | 'audit' | 'audit_prompt' | 'audit_responds_prompt' | 'audit_feature'
export type TurnStageField = 'use' | 'pauses'
export type CommandsField = 'surfaces' | 'first_run' | 'backend_setting' | 'key_setting' | 'app_name' | 'max_key_attempts' | 'consent'
export type CommandField = 'usage' | 'description' | 'aliases' | 'surfaces' | 'reason'
export type ProviderField = 'name' | 'blurb' | 'key_prefix' | 'wrong_message' | 'steps' | 'test_url'
export type MailDecisionField = 'port' | 'send_setting' | 'delay_seconds' | 'ceiling' | 'irreversible' | 'of'

export type SectionAction =
  | { type: 'addLoop'; name: string }
  | { type: 'removeLoop'; name: string }
  /** `gate`: undefined removes it, null is a gate with its defaults, a boolean or a switch feature id sets `control_state`. */
  | { type: 'setLoop'; name: string; field: LoopField; value: Json | undefined }
  | { type: 'toggleLoopTool'; name: string; tool: string }
  | { type: 'addMemory'; store?: string }
  | { type: 'removeMemory' }
  | { type: 'setMemory'; field: MemoryField; value: Json | undefined }
  | { type: 'addPlans'; store?: string }
  | { type: 'removePlans' }
  | { type: 'setPlans'; field: PlansField; value: Json | undefined }
  | { type: 'addGoals'; store?: string }
  | { type: 'removeGoals' }
  | { type: 'setGoals'; field: GoalsField; value: Json | undefined }
  | { type: 'addTurn'; name: string }
  | { type: 'removeTurn'; name: string }
  | { type: 'setTurn'; name: string; field: TurnField; value: Json | undefined }
  /** `use`: classify, loop:<name>, memory, plans, goals, audit or app:<name>. The id is made from it when not given. */
  | { type: 'addTurnStage'; turn: string; use: string; id?: string }
  | { type: 'removeTurnStage'; turn: string; id: string }
  | { type: 'moveTurnStage'; turn: string; id: string; by: -1 | 1 }
  | { type: 'setTurnStage'; turn: string; id: string; field: TurnStageField; value: Json | undefined }
  | { type: 'addCommands' }
  | { type: 'removeCommands' }
  | { type: 'setCommands'; field: CommandsField; value: Json | undefined }
  | { type: 'addCommand'; name: string }
  | { type: 'removeCommand'; name: string }
  | { type: 'setCommand'; name: string; field: CommandField; value: Json | undefined }
  | { type: 'addProvider'; id: string }
  | { type: 'removeProvider'; id: string }
  | { type: 'setProvider'; id: string; field: ProviderField; value: Json | undefined }
  | { type: 'addMailDecision'; name: string; operation: MailDecisionOperation }
  | { type: 'setMailDecision'; name: string; field: MailDecisionField; value: Json | undefined }

// ---------------------------------------------------------------------------
// Reading the design
// ---------------------------------------------------------------------------

const sectionOf = (d: Draft, key: string): Obj | undefined => (isObject(d[key]) ? (d[key] as Obj) : undefined)
const entry = (d: Draft, key: string, name: string): Obj | undefined => {
  const s = sectionOf(d, key)
  return s && isObject(s[name]) ? (s[name] as Obj) : undefined
}
const keys = (d: Draft, key: string): string[] => Object.keys(sectionOf(d, key) ?? {})
const features = (d: Draft): Obj[] => (Array.isArray(d.features) ? d.features.filter(isObject) : [])
const featureOf = (d: Draft, id: string): Obj | undefined => features(d).find((f) => f.id === id)
const isInt = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max
const text = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''
const strings = (v: Json | undefined): string[] => (Array.isArray(v) ? v.map(String) : [])

/** Records stores that survive a restart: the only kind a loop pause, memory, plans or goals may keep their data in. */
export function persistedStores(d: Draft): string[] {
  const r = sectionOf(d, 'records') ?? {}
  return Object.keys(r).filter((k) => isObject(r[k]) && (r[k] as Obj).persist === true)
}

/** Features of one of these kinds, by id. */
export function featuresOfKind(d: Draft, ...kinds: string[]): string[] {
  return features(d).filter((f) => kinds.includes(String(f.kind))).map((f) => String(f.id))
}

/** Switch features a memory layer (digest, reviewer) may sit behind: off by default and not locked, so a person can turn them on. */
export function optInSwitches(d: Draft): string[] {
  return features(d).filter((f) => f.kind === 'switch' && f.default !== true && f.locked !== true).map((f) => String(f.id))
}

export const mailboxPorts = (d: Draft): string[] => {
  const p = sectionOf(d, 'ports') ?? {}
  return Object.keys(p).filter((k) => isObject(p[k]) && (p[k] as Obj).kind === 'mailbox')
}

/** Decisions a restore may put back. */
export const restorableDecisions = (d: Draft): string[] => {
  const s = sectionOf(d, 'decisions') ?? {}
  return Object.keys(s).filter((k) => isObject(s[k]) && ((s[k] as Obj).operation === 'organise' || (s[k] as Obj).operation === 'junk_move'))
}

/** `restore.of` is one decision name or a list of them (one restore covering several): why a value is not one, or null. */
const restoreOfProblem = (d: Draft, v: unknown): string | null => {
  const ok = restorableDecisions(d)
  const names = Array.isArray(v) ? v : [v]
  if (Array.isArray(v) && (v.length === 0 || new Set(v).size !== v.length)) return 'List each decision to put back once.'
  const bad = names.find((n) => typeof n !== 'string' || !ok.includes(n))
  return bad === undefined ? null : `"${String(bad)}" is not an organise or junk_move decision.`
}

/** Boolean settings that do not default to on: a send setting must start off. A mailbox's read setting is not offered: reading is not sending. */
export const offByDefaultSettings = (d: Draft): string[] => {
  const s = sectionOf(d, 'settings') ?? {}
  const ports = sectionOf(d, 'ports') ?? {}
  const reads = new Set(Object.values(ports).filter(isObject).map((p) => p.read_setting))
  return Object.keys(s).filter((k) => isObject(s[k]) && (s[k] as Obj).type === 'boolean' && (s[k] as Obj).default !== true && !reads.has(k))
}

/** The stage uses a turn may be given right now: built-ins, one per loop; `app:<name>` is typed. */
export function stageUseOptions(d: Draft): string[] {
  return [...BUILTIN_STAGES, ...keys(d, 'loops').map((l) => `loop:${l}`)]
}

/** Where a stage of any turn uses what, as `turn.stageId`, for refusing a removal that would leave a stage pointing at nothing. */
function stageUsers(d: Draft, use: string): string[] {
  const out: string[] = []
  for (const [name, turn] of Object.entries(sectionOf(d, 'turn') ?? {})) {
    if (!isObject(turn) || !Array.isArray(turn.stages)) continue
    for (const s of turn.stages) if (isObject(s) && s.use === use) out.push(`${name}.${String(s.id)}`)
  }
  return out
}

/** What in the design uses a records store, for the message that refuses a store shared by two sections. */
function storeUsers(d: Draft, store: string, except?: string): string[] {
  const out: string[] = []
  if (except !== 'memory' && sectionOf(d, 'memory')?.store === store) out.push('memory')
  if (except !== 'plans' && sectionOf(d, 'plans')?.store === store) out.push('plans')
  if (except !== 'goals' && sectionOf(d, 'goals')?.store === store) out.push('goals')
  return out
}

function firstFreeStore(d: Draft): string | undefined {
  return persistedStores(d).find((s) => storeUsers(d, s).length === 0)
}

const toolsOf = (d: Draft) => keys(d, 'tools')

// ---------------------------------------------------------------------------
// Refusals
// ---------------------------------------------------------------------------

function storeRefusal(d: Draft, store: unknown, section: 'memory' | 'plans' | 'goals' | 'a paused run'): string | null {
  if (typeof store !== 'string' || !isObject((sectionOf(d, 'records') ?? {})[store])) return `There are no records "${String(store)}": add them under Records first.`
  if (!persistedStores(d).includes(store)) return `records.${store} does not survive a restart: ${section} must be kept, so give it persist: true.`
  if (section === 'plans' || section === 'goals') {
    const other = section === 'plans' ? 'goals' : 'plans'
    if (sectionOf(d, other)?.store === store) return `"${store}" is already the store of ${other}: give each its own records store.`
  }
  return null
}


function featureChoiceRefusal(d: Draft, id: unknown, kinds: string[], what: string): string | null {
  if (typeof id !== 'string' || !featureOf(d, id)) return `There is no feature "${String(id)}".`
  const kind = String(featureOf(d, id)!.kind)
  return kinds.includes(kind) ? null : `${what} takes a ${kinds.join(' or ')} feature, and "${id}" is a ${kind}.`
}

/** boolean, or a switch feature id, or nothing */
function onOrFeatureRefusal(d: Draft, v: Json | undefined, what: string): string | null {
  if (v === undefined || typeof v === 'boolean') return null
  return featureChoiceRefusal(d, v, ['switch'], what)
}

const turnOf = (d: Draft, name: string) => entry(d, 'turn', name)
const stagesOf = (turn: Obj): Obj[] => (Array.isArray(turn.stages) ? turn.stages.filter(isObject) : [])

function stageUseRefusal(d: Draft, use: unknown): string | null {
  if (typeof use !== 'string') return 'A stage uses classify, loop:<name>, memory, plans, goals, audit or app:<name>.'
  if ((BUILTIN_STAGES as readonly string[]).includes(use)) return null
  if (use.startsWith('loop:')) return keys(d, 'loops').includes(use.slice(5)) ? null : `"${use.slice(5)}" is not one of the design's loops.`
  if (use.startsWith('app:')) return IDENT.test(use.slice(4)) ? null : 'An app stage is app: and a name that starts with a lower-case letter and uses letters, digits and _.'
  return `"${use}" is not a stage: use classify, loop:<name>, memory, plans, goals, audit or app:<name>.`
}

function commandsOf(d: Draft): Obj | undefined {
  return sectionOf(d, 'commands')
}
const rowsOf = (c: Obj): Obj[] => (Array.isArray(c.table) ? c.table.filter(isObject) : [])
const rowOf = (d: Draft, name: string): Obj | undefined => rowsOf(commandsOf(d) ?? {}).find((r) => r.name === name)
const providersOf = (c: Obj): Obj[] => (Array.isArray(c.providers) ? c.providers.filter(isObject) : [])

/** Why a section action would be refused; null when it is fine; undefined when the action is not a section action. */
export function explainSectionRefusal(state: DesignState, action: { type: string }): string | null | undefined {
  const d = state.draft
  const a = action as SectionAction
  switch (a.type) {
    case 'addLoop':
      if (!IDENT.test(a.name)) return 'A loop name starts with a lower-case letter and uses letters, digits and _.'
      if (keys(d, 'loops').includes(a.name)) return `There is already a loop "${a.name}".`
      return toolsOf(d).length === 0 ? 'A loop calls tools: add a tool first.' : null
    case 'removeLoop': {
      if (!entry(d, 'loops', a.name)) return `There is no loop "${a.name}".`
      const users = stageUsers(d, `loop:${a.name}`)
      return users.length ? `"${a.name}" is still used by the turn stage ${users.join(', ')}.` : null
    }
    case 'setLoop': {
      const loop = entry(d, 'loops', a.name)
      if (!loop) return `There is no loop "${a.name}".`
      const v = a.value
      switch (a.field) {
        case 'description':
          return null
        case 'system':
          return text(v) ? null : 'A loop needs the instructions it gives the model.'
        case 'max_steps':
          return isInt(v, 1, 50) ? null : 'The iteration limit is a whole number from 1 to 50.'
        case 'on_out_of_steps':
          return v === undefined || (OUT_OF_STEPS as readonly Json[]).includes(v as Json) ? null : 'Out of steps the loop summarizes or escalates.'
        case 'gate':
          return v === null ? null : onOrFeatureRefusal(d, v, 'The gate')
        case 'pause':
          if (v === undefined) return null
          return storeRefusal(d, v, 'a paused run')
        default:
          return `"${String((a as { field: unknown }).field)}" is not a field of a loop.`
      }
    }
    case 'toggleLoopTool': {
      const loop = entry(d, 'loops', a.name)
      if (!loop) return `There is no loop "${a.name}".`
      const has = strings(loop.tools).includes(a.tool)
      if (!has && !toolsOf(d).includes(a.tool)) return `There is no tool "${a.tool}".`
      return has && strings(loop.tools).length === 1 ? 'A loop needs at least one tool.' : null
    }
    case 'addMemory':
    case 'addPlans':
    case 'addGoals': {
      const key = a.type === 'addMemory' ? 'memory' : a.type === 'addPlans' ? 'plans' : 'goals'
      if (sectionOf(d, key)) return `The design already has ${key}.`
      const store = a.store ?? firstFreeStore(d)
      if (store === undefined) return `${key} needs a records store that is kept (persist: true) and not used by another section: add one under Records.`
      return storeRefusal(d, store, key) ?? (storeUsers(d, store).length ? `"${store}" is already the store of ${storeUsers(d, store).join(', ')}.` : null)
    }
    case 'removeMemory':
    case 'removePlans':
    case 'removeGoals': {
      const key = a.type === 'removeMemory' ? 'memory' : a.type === 'removePlans' ? 'plans' : 'goals'
      if (!sectionOf(d, key)) return `The design has no ${key}.`
      const users = stageUsers(d, key)
      return users.length ? `${key} is still used by the turn stage ${users.join(', ')}.` : null
    }
    case 'setMemory': {
      const m = sectionOf(d, 'memory')
      if (!m) return 'The design has no memory yet.'
      const v = a.value
      switch (a.field) {
        case 'store':
          return storeRefusal(d, v, 'memory')
        case 'write_mode':
          return v === undefined || (WRITE_MODES as readonly Json[]).includes(v as Json) ? null : 'A write mode is auto, staged or user_only.'
        case 'write_mode_feature': {
          if (v === undefined) return null
          const bad = featureChoiceRefusal(d, v, ['mode'], 'The write mode')
          if (bad) return bad
          const choices = strings(featureOf(d, String(v))!.choices)
          const off = choices.filter((c) => !(WRITE_MODES as readonly string[]).includes(c))
          return off.length ? `The choices ${off.join(', ')} of "${String(v)}" are not write modes (auto, staged, user_only).` : null
        }
        case 'write_gate':
        case 'audit_log':
          return onOrFeatureRefusal(d, v, a.field === 'write_gate' ? 'The write gate' : 'The audit log')
        case 'budget_chars':
          return v === undefined || isInt(v, 200, 100000) ? null : 'The budget is a whole number of characters from 200 to 100000.'
        case 'digest':
        case 'reviewer': {
          if (v === undefined) return null
          const bad = featureChoiceRefusal(d, v, ['switch'], `The ${a.field}`)
          if (bad) return bad
          const f = featureOf(d, String(v))!
          if (f.default === true) return `"${String(v)}" is on by default, but the ${a.field} writes memory without being asked: it must be off by default.`
          return f.locked === true ? `"${String(v)}" is locked: a person could never turn the ${a.field} on.` : null
        }
        case 'reviewer_every':
          if (!isObject(m.reviewer)) return 'Choose the reviewer switch first.'
          return v === undefined || isInt(v, 1, 100) ? null : 'Every is a whole number of turns from 1 to 100.'
        default:
          return `"${String((a as { field: unknown }).field)}" is not a field of memory.`
      }
    }
    case 'setPlans': {
      if (!sectionOf(d, 'plans')) return 'The design has no plans yet.'
      if (a.field === 'store') return storeRefusal(d, a.value, 'plans')
      if (a.field === 'feature') return a.value === undefined ? null : featureChoiceRefusal(d, a.value, ['switch', 'mode'], 'Plans')
      if (a.field === 'max_tasks') return a.value === undefined || isInt(a.value, 1, 100) ? null : 'The most steps is a whole number from 1 to 100.'
      return `"${String((a as { field: unknown }).field)}" is not a field of plans.`
    }
    case 'setGoals': {
      if (!sectionOf(d, 'goals')) return 'The design has no goals yet.'
      if (a.field === 'store') return storeRefusal(d, a.value, 'goals')
      if (a.field === 'feature') return a.value === undefined ? null : featureChoiceRefusal(d, a.value, ['switch'], 'Goals')
      return `"${String((a as { field: unknown }).field)}" is not a field of goals.`
    }
    case 'addTurn':
      if (!IDENT.test(a.name)) return 'A turn name starts with a lower-case letter and uses letters, digits and _.'
      return keys(d, 'turn').includes(a.name) ? `There is already a turn "${a.name}".` : null
    case 'removeTurn':
      return turnOf(d, a.name) ? null : `There is no turn "${a.name}".`
    case 'setTurn': {
      const t = turnOf(d, a.name)
      if (!t) return `There is no turn "${a.name}".`
      const v = a.value
      switch (a.field) {
        case 'description':
          return null
        case 'classifier':
          if (v === undefined && stagesOf(t).some((s) => s.use === 'classify')) return 'A stage still classifies: remove that stage first.'
          return null
        case 'audit':
          if (v === undefined && stagesOf(t).some((s) => s.use === 'audit')) return 'A stage still audits: remove that stage first.'
          return null
        case 'classifier_system':
          if (!isObject(t.classifier)) return 'The turn has no classifier yet.'
          return text(v) ? null : 'The classifier needs to be told what it is asked.'
        case 'classifier_intents': {
          if (!isObject(t.classifier)) return 'The turn has no classifier yet.'
          const list = Array.isArray(v) ? v : []
          if (list.length === 0) return 'The classifier needs at least one intent.'
          if (!list.every((x) => typeof x === 'string' && IDENT.test(x))) return 'An intent starts with a lower-case letter and uses letters, digits and _.'
          return new Set(list).size === list.length ? null : 'An intent is listed twice.'
        }
        case 'audit_prompt':
        case 'audit_responds_prompt':
          if (!isObject(t.audit)) return 'The turn has no reply audit yet.'
          return text(v) ? null : 'The audit needs its question.'
        case 'audit_feature':
          if (!isObject(t.audit)) return 'The turn has no reply audit yet.'
          return v === undefined ? null : featureChoiceRefusal(d, v, ['switch'], 'The audit')
        default:
          return `"${String((a as { field: unknown }).field)}" is not a field of a turn.`
      }
    }
    case 'addTurnStage': {
      const t = turnOf(d, a.turn)
      if (!t) return `There is no turn "${a.turn}".`
      const bad = stageUseRefusal(d, a.use)
      if (bad) return bad
      if (a.id !== undefined) {
        if (!IDENT.test(a.id)) return 'A stage id starts with a lower-case letter and uses letters, digits and _.'
        if (a.id === 'respond') return '"respond" is the stage every turn ends with; it is added for you.'
        if (stagesOf(t).some((s) => s.id === a.id)) return `There is already a stage "${a.id}".`
      }
      return null
    }
    case 'removeTurnStage':
    case 'moveTurnStage':
    case 'setTurnStage': {
      const t = turnOf(d, a.turn)
      if (!t) return `There is no turn "${a.turn}".`
      const stages = stagesOf(t)
      const at = stages.findIndex((s) => s.id === a.id)
      if (at < 0) return `There is no stage "${a.id}" in "${a.turn}".`
      if (a.type === 'removeTurnStage') return stages.length === 1 ? 'A turn needs at least one stage.' : null
      if (a.type === 'moveTurnStage') {
        const to = at + a.by
        return to < 0 || to >= stages.length ? 'The stage cannot move further that way.' : null
      }
      if (a.field === 'use') return stageUseRefusal(d, a.value)
      if (a.field === 'pauses') {
        if (a.value === undefined) return null
        return Array.isArray(a.value) && a.value.every((x) => typeof x === 'string' && IDENT.test(x)) ? null : 'A status starts with a lower-case letter and uses letters, digits and _.'
      }
      return `"${String((a as { field: unknown }).field)}" is not a field of a stage.`
    }
    case 'addCommands':
      return commandsOf(d) ? 'The design already has a command table.' : null
    case 'removeCommands':
      return commandsOf(d) ? null : 'The design has no command table.'
    case 'setCommands': {
      const c = commandsOf(d)
      if (!c) return 'The design has no command table yet.'
      const v = a.value
      switch (a.field) {
        case 'surfaces': {
          const list = Array.isArray(v) ? v : []
          if (list.length === 0) return 'A design has at least one surface.'
          if (!list.every((x) => typeof x === 'string' && SURFACE.test(x))) return 'A surface is one lower-case word.'
          if (new Set(list).size !== list.length) return 'A surface is named twice.'
          const used = rowsOf(c).filter((r) => typeof r.surfaces === 'string' && r.surfaces.endsWith('-only') && !list.includes(r.surfaces.slice(0, -5)))
          return used.length ? `${used.map((r) => String(r.name)).join(', ')} ${used.length === 1 ? 'is' : 'are'} only on a surface this would remove.` : null
        }
        case 'first_run': {
          if (v === undefined) return null
          if (isObject(c.first_run)) return 'The design already has a first run.'
          if (providersOf(c).length === 0) return 'A first run offers providers: add a provider first.'
          const settings = sectionOf(d, 'settings') ?? {}
          return Object.values(settings).some((s) => isObject(s) && s.secret === true) ? null : 'A first run saves a key: add a setting with secret: true first.'
        }
        case 'backend_setting':
        case 'key_setting': {
          if (!isObject(c.first_run)) return 'Add the first run first.'
          const s = entry(d, 'settings', String(v))
          if (!s) return `"${String(v)}" is not one of the design's settings.`
          return a.field === 'key_setting' && s.secret !== true ? `"${String(v)}" holds a key, so it must be a setting with secret: true.` : null
        }
        case 'app_name':
          if (!isObject(c.first_run)) return 'Add the first run first.'
          return text(v) ? null : 'The first run needs the app\'s name.'
        case 'max_key_attempts':
          if (!isObject(c.first_run)) return 'Add the first run first.'
          return v === undefined || isInt(v, 1, 10) ? null : 'The attempts are a whole number from 1 to 10.'
        case 'consent':
          return v === undefined || text(v) ? null : 'The terms need a version.'
        default:
          return `"${String((a as { field: unknown }).field)}" is not a field of the command table.`
      }
    }
    case 'addCommand': {
      const c = commandsOf(d)
      if (!c) return 'The design has no command table yet.'
      if (!COMMAND_NAME.test(a.name)) return 'A command is a slash and lower-case words, such as "/memory forget".'
      return rowOf(d, a.name) ? `"${a.name}" is in the table already.` : null
    }
    case 'removeCommand': {
      const c = commandsOf(d)
      if (!c || !rowOf(d, a.name)) return `There is no command "${a.name}".`
      return rowsOf(c).length === 1 ? 'The table needs at least one command.' : null
    }
    case 'setCommand': {
      const c = commandsOf(d)
      const row = rowOf(d, a.name)
      if (!c || !row) return `There is no command "${a.name}".`
      const v = a.value
      switch (a.field) {
        case 'usage':
        case 'description':
          return text(v) ? null : `A command needs its ${a.field}.`
        case 'aliases':
          if (v === undefined) return null
          return Array.isArray(v) && v.every((x) => typeof x === 'string' && ALIAS.test(x)) ? null : 'An alias is a slash and one lower-case word.'
        case 'surfaces': {
          if (v === 'both') return null
          const m = typeof v === 'string' ? /^([a-z][a-z0-9]*)-only$/.exec(v) : null
          return m && strings(c.surfaces).includes(m[1]!) ? null : `Choose both, or one surface alone (${strings(c.surfaces).join(', ')}).`
        }
        case 'reason':
          return v === undefined || text(v) ? null : 'Say why the other surface does not have it.'
        default:
          return `"${String((a as { field: unknown }).field)}" is not a field of a command.`
      }
    }
    case 'addProvider': {
      const c = commandsOf(d)
      if (!c) return 'The design has no command table yet.'
      if (!PROVIDER_ID.test(a.id)) return 'A provider id is lower-case words joined by hyphens.'
      return providersOf(c).some((p) => p.id === a.id) ? `There is already a provider "${a.id}".` : null
    }
    case 'removeProvider': {
      const c = commandsOf(d)
      if (!c || !providersOf(c).some((p) => p.id === a.id)) return `There is no provider "${a.id}".`
      return providersOf(c).length === 1 && isObject(c.first_run) ? 'The first run offers providers: remove the first run before the last provider.' : null
    }
    case 'setProvider': {
      const c = commandsOf(d)
      if (!c || !providersOf(c).some((p) => p.id === a.id)) return `There is no provider "${a.id}".`
      const v = a.value
      switch (a.field) {
        case 'name':
        case 'blurb':
        case 'key_prefix':
        case 'wrong_message':
          return text(v) ? null : `A provider needs its ${a.field.replace('_', ' ')}.`
        case 'steps':
          return Array.isArray(v) && v.length > 0 && v.every(text) ? null : 'A provider needs at least one step.'
        case 'test_url':
          return v === undefined || (typeof v === 'string' && v.startsWith('https://') && v.length > 8) ? null : 'The check is an https address.'
        default:
          return `"${String((a as { field: unknown }).field)}" is not a field of a provider.`
      }
    }
    case 'addMailDecision': {
      if (!IDENT.test(a.name)) return 'A decision name starts with a lower-case letter and uses letters, digits and _.'
      if (keys(d, 'decisions').includes(a.name)) return `There is already a decision "${a.name}".`
      if (!(MAIL_DECISION_OPERATIONS as readonly string[]).includes(a.operation)) return `"${String(a.operation)}" is not a mail decision.`
      if (a.operation === 'restore') return restorableDecisions(d).length ? null : 'A restore puts back an organise or junk_move decision: add one first.'
      return mailboxPorts(d).length ? null : 'A mail decision acts on a mailbox: add a mailbox port first.'
    }
    case 'setMailDecision': {
      const dec = entry(d, 'decisions', a.name)
      if (!dec || !(MAIL_DECISION_OPERATIONS as readonly Json[]).includes(dec.operation as Json)) return `"${a.name}" is not a mail decision.`
      const op = String(dec.operation)
      const v = a.value
      const only = (ops: string[], what: string): string | null => (ops.includes(op) ? null : `${what} is not a field of a ${op} decision.`)
      switch (a.field) {
        case 'port':
          return only(['send', 'organise', 'junk_move'], 'The mailbox') ?? (typeof v === 'string' && mailboxPorts(d).includes(v) ? null : `"${String(v)}" is not a mailbox port.`)
        case 'send_setting': {
          const bad = only(['send'], 'The send setting')
          if (bad) return bad
          const s = typeof v === 'string' ? entry(d, 'settings', v) : undefined
          if (!s) return `"${String(v)}" is not a setting.`
          if (s.type !== 'boolean') return `"${String(v)}" must be a boolean setting.`
          return s.default === true ? `"${String(v)}" must not default to on: nothing is sent from a mailbox until its owner says so.` : null
        }
        case 'delay_seconds':
          return only(['send'], 'The delay') ?? (v === undefined || isInt(v, 0, 3600) ? null : 'The delay is a whole number of seconds from 0 to 3600.')
        case 'ceiling':
          return only(['organise', 'junk_move'], 'The ceiling') ?? (v === undefined || isInt(v, 1, 200) ? null : 'The ceiling is a whole number from 1 to 200.')
        case 'irreversible':
          return only(['organise', 'junk_move'], 'Irreversible') ?? (v === undefined || typeof v === 'boolean' ? null : 'Irreversible is yes or no.')
        case 'of':
          return only(['restore'], 'The decision to put back') ?? restoreOfProblem(d, v)
        default:
          return `"${String((a as { field: unknown }).field)}" is not a field of a mail decision.`
      }
    }
    default:
      return undefined
  }
}

// ---------------------------------------------------------------------------
// Edits (the draft is already a copy; the action was already checked)
// ---------------------------------------------------------------------------

function ensure(d: Draft, key: string): Obj {
  if (!isObject(d[key])) d[key] = {}
  return d[key] as Obj
}
function dropIfEmpty(d: Draft, key: string): void {
  if (isObject(d[key]) && Object.keys(d[key] as Obj).length === 0) delete d[key]
}
function put(target: Obj, key: string, value: Json | undefined): void {
  if (value === undefined || (Array.isArray(value) && value.length === 0) || value === '') delete target[key]
  else target[key] = value
}
const turnStageId = (turn: Obj, use: string): string => {
  const base = (use.includes(':') ? use.split(':')[1]! : use).replace(/^respond$/, 'reply')
  const taken = new Set(stagesOf(turn).map((s) => String(s.id)))
  if (!taken.has(base)) return base
  for (let i = 2; ; i++) if (!taken.has(`${base}${i}`)) return `${base}${i}`
}

/** Applies a section action to the draft; false when the action is not one of these (or changes nothing). */
export function applySectionAction(d: Draft, action: { type: string }): boolean {
  const a = action as SectionAction
  switch (a.type) {
    case 'addLoop':
      ensure(d, 'loops')[a.name] = { system: 'Say what the assistant may do and how it should answer.', tools: [toolsOf(d)[0]!], max_steps: 8 }
      return true
    case 'removeLoop':
      delete ensure(d, 'loops')[a.name]
      dropIfEmpty(d, 'loops')
      return true
    case 'setLoop': {
      const loop = entry(d, 'loops', a.name)
      if (!loop) return false
      if (a.field === 'on_out_of_steps') {
        const g = isObject(loop.guards) ? loop.guards : {}
        if (a.value === undefined) delete loop.guards
        else loop.guards = { ...g, on_out_of_steps: a.value }
      } else if (a.field === 'gate') {
        if (a.value === undefined) delete loop.gate
        else loop.gate = a.value === null ? {} : { control_state: a.value }
      } else if (a.field === 'pause') {
        if (a.value === undefined) delete loop.pause
        else loop.pause = { records: a.value }
      } else put(loop, a.field, a.value)
      return true
    }
    case 'toggleLoopTool': {
      const loop = entry(d, 'loops', a.name)
      if (!loop) return false
      const have = strings(loop.tools)
      const all = toolsOf(d)
      // keep the order of the tools section so the file reads the same however the boxes were ticked
      loop.tools = all.filter((t) => (t === a.tool ? !have.includes(t) : have.includes(t)))
      if (have.some((t) => !all.includes(t))) loop.tools = [...(loop.tools as string[]), ...have.filter((t) => !all.includes(t) && t !== a.tool)]
      return true
    }
    case 'addMemory':
      d.memory = { store: a.store ?? firstFreeStore(d)! }
      return true
    case 'addPlans':
      d.plans = { store: a.store ?? firstFreeStore(d)! }
      return true
    case 'addGoals':
      d.goals = { store: a.store ?? firstFreeStore(d)! }
      return true
    case 'removeMemory':
      delete d.memory
      return true
    case 'removePlans':
      delete d.plans
      return true
    case 'removeGoals':
      delete d.goals
      return true
    case 'setMemory': {
      const m = sectionOf(d, 'memory')
      if (!m) return false
      if (a.field === 'write_mode' || a.field === 'write_mode_feature') {
        // the two say the same thing: setting one removes the other
        delete m.write_mode
        delete m.write_mode_feature
        put(m, a.field, a.value)
      } else if (a.field === 'digest' || a.field === 'reviewer') {
        if (a.value === undefined) delete m[a.field]
        else m[a.field] = { ...(isObject(m[a.field]) ? (m[a.field] as Obj) : {}), feature: a.value }
      } else if (a.field === 'reviewer_every') {
        const r = m.reviewer as Obj
        if (a.value === undefined) delete r.every
        else r.every = a.value
      } else if ((a.field === 'write_gate' || a.field === 'audit_log') && a.value === false) delete m[a.field]
      else put(m, a.field, a.value)
      return true
    }
    case 'setPlans':
    case 'setGoals': {
      const s = sectionOf(d, a.type === 'setPlans' ? 'plans' : 'goals')
      if (!s) return false
      put(s, a.field, a.value)
      return true
    }
    case 'addTurn': {
      const loop = keys(d, 'loops')[0]
      ensure(d, 'turn')[a.name] = { stages: [loop ? { id: loop, use: `loop:${loop}` } : { id: 'reply', use: 'app:reply' }] }
      return true
    }
    case 'removeTurn':
      delete ensure(d, 'turn')[a.name]
      dropIfEmpty(d, 'turn')
      return true
    case 'setTurn': {
      const t = turnOf(d, a.name)
      if (!t) return false
      const cl = isObject(t.classifier) ? t.classifier : undefined
      const au = isObject(t.audit) ? t.audit : undefined
      switch (a.field) {
        case 'description':
          put(t, 'description', a.value)
          return true
        case 'classifier':
          if (a.value === undefined) delete t.classifier
          else if (!cl) t.classifier = { system: 'Say what the message is asking for, how risky it is and whether a person must approve.', intents: ['chat'] }
          else return false
          return true
        case 'audit':
          if (a.value === undefined) delete t.audit
          else if (!au) t.audit = { audit_prompt: 'Does the reply claim work that was not recorded?', responds_prompt: 'Does the reply answer the message at all?' }
          else return false
          return true
        case 'classifier_system':
          if (cl) cl.system = a.value as Json
          return !!cl
        case 'classifier_intents':
          if (cl) cl.intents = a.value as Json
          return !!cl
        case 'audit_prompt':
          if (au) au.audit_prompt = a.value as Json
          return !!au
        case 'audit_responds_prompt':
          if (au) au.responds_prompt = a.value as Json
          return !!au
        case 'audit_feature':
          if (au) put(au, 'feature', a.value)
          return !!au
        default:
          return false
      }
    }
    case 'addTurnStage': {
      const t = turnOf(d, a.turn)
      if (!t || !Array.isArray(t.stages)) return false
      t.stages.push({ id: a.id ?? turnStageId(t, a.use), use: a.use })
      return true
    }
    case 'removeTurnStage':
    case 'moveTurnStage':
    case 'setTurnStage': {
      const t = turnOf(d, a.turn)
      if (!t || !Array.isArray(t.stages)) return false
      const at = t.stages.findIndex((s) => isObject(s) && s.id === a.id)
      if (at < 0) return false
      if (a.type === 'removeTurnStage') {
        t.stages.splice(at, 1)
        return true
      }
      if (a.type === 'moveTurnStage') {
        const other = t.stages[at + a.by]!
        t.stages[at + a.by] = t.stages[at]!
        t.stages[at] = other
        return true
      }
      const stage = t.stages[at] as Obj
      if (a.field === 'use') {
        if (stage.use !== a.value) delete stage.pauses
        stage.use = a.value as Json
      } else put(stage, 'pauses', a.value)
      return true
    }
    case 'addCommands': {
      const name = isObject(d.identity) && typeof d.identity.name === 'string' ? d.identity.name : 'the app'
      d.commands = { surfaces: ['cli', 'window'], table: [{ name: '/help', usage: '/help', description: `Show what ${name} understands.`, surfaces: 'both' }] }
      return true
    }
    case 'removeCommands':
      delete d.commands
      return true
    case 'setCommands': {
      const c = commandsOf(d)
      if (!c) return false
      if (a.field === 'surfaces') c.surfaces = a.value as Json
      else if (a.field === 'consent') {
        if (a.value === undefined) delete c.consent
        else c.consent = { version: a.value }
      } else if (a.field === 'first_run') {
        if (a.value === undefined) {
          delete c.first_run
          return true
        }
        const settings = sectionOf(d, 'settings') ?? {}
        const names = Object.keys(settings)
        const secret = names.find((k) => isObject(settings[k]) && (settings[k] as Obj).secret === true)!
        const backend = names.find((k) => isObject(settings[k]) && (settings[k] as Obj).type === 'enum') ?? names.find((k) => k !== secret) ?? secret
        const app = isObject(d.identity) && typeof d.identity.name === 'string' ? d.identity.name : 'the app'
        c.first_run = { backend_setting: backend, key_setting: secret, copy: { app_name: app, welcome: [`Welcome to ${app}.`], skipped: [], no_key: [], saved: ['Saved {provider}.'] } }
      } else {
        const f = c.first_run as Obj
        if (a.field === 'app_name') (f.copy as Obj).app_name = a.value as Json
        else put(f, a.field, a.value)
      }
      return true
    }
    case 'addCommand': {
      const c = commandsOf(d)
      if (!c || !Array.isArray(c.table)) return false
      c.table.push({ name: a.name, usage: a.name, description: 'Say what this command does.', surfaces: 'both' })
      return true
    }
    case 'removeCommand': {
      const c = commandsOf(d)
      if (!c || !Array.isArray(c.table)) return false
      c.table = c.table.filter((r) => !(isObject(r) && r.name === a.name))
      return true
    }
    case 'setCommand': {
      const row = rowOf(d, a.name)
      if (!row) return false
      if (a.field === 'surfaces') {
        row.surfaces = a.value as Json
        if (a.value === 'both') delete row.reason
      } else put(row, a.field, a.value)
      return true
    }
    case 'addProvider': {
      const c = commandsOf(d)
      if (!c) return false
      const list = Array.isArray(c.providers) ? c.providers : (c.providers = [])
      list.push({
        id: a.id, name: a.id, blurb: 'Say who this is for and what it costs.', key_prefix: 'key-',
        wrong_message: 'That does not look like a key from this provider.', steps: ['Create an account and copy a key.'],
      })
      return true
    }
    case 'removeProvider': {
      const c = commandsOf(d)
      if (!c || !Array.isArray(c.providers)) return false
      c.providers = c.providers.filter((p) => !(isObject(p) && p.id === a.id))
      if ((c.providers as Json[]).length === 0) delete c.providers
      return true
    }
    case 'setProvider': {
      const c = commandsOf(d)
      const p = c ? providersOf(c).find((x) => x.id === a.id) : undefined
      if (!p) return false
      if (a.field === 'test_url') {
        if (a.value === undefined) delete p.test
        else p.test = { url: a.value, headers: isObject(p.test) && isObject(p.test.headers) ? p.test.headers : {} }
      } else p[a.field] = a.value as Json
      return true
    }
    case 'addMailDecision': {
      const decisions = ensure(d, 'decisions')
      if (a.operation === 'restore') {
        decisions[a.name] = { part: 'parts.mail_change@1', operation: 'restore', needs: 'approval', of: restorableDecisions(d)[0]! }
        return true
      }
      const port = mailboxPorts(d)[0]!
      if (a.operation === 'send') {
        const settings = ensure(d, 'settings')
        let send = offByDefaultSettings(d)[0]
        if (!send) {
          send = `${a.name}Send`
          for (let i = 2; send in settings; i++) send = `${a.name}Send${i}`
          settings[send] = { type: 'boolean', default: false, help: 'Lets the app send from this mailbox once a person approves a message.' }
        }
        decisions[a.name] = { part: 'parts.mail_send@1', operation: 'send', needs: 'approval', port, send_setting: send }
      } else decisions[a.name] = { part: 'parts.mail_change@1', operation: a.operation, needs: 'approval', port }
      return true
    }
    case 'setMailDecision': {
      const dec = entry(d, 'decisions', a.name)
      if (!dec) return false
      if (a.field === 'irreversible' && a.value === false) delete dec.irreversible
      else put(dec, a.field, a.value)
      return true
    }
    default:
      return false
  }
}
