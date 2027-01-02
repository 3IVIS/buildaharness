// What the design reader accepts of a design (plans/app_web_export_plan.md, layers 1 and 2). The reader runs designs written by
// strangers, so this is an allow-list: every key it does not name is refused, and so is anything it has no fixed code for. It is
// deliberately narrower than the design format and than the generator.
import { validateDesign, type AppDesign, type PartCatalogue } from '@buildaharness/flow-spec/design'
import type { Issue } from './model.js'

/** The providers whose loss a page can bound (an OpenRouter key limit, a DeepSeek prepaid balance). */
export const READER_BACKENDS = ['openrouter', 'deepseek']

export const READER_LIMITS = {
  designChars: 64_000,
  actions: 10,
  nodes: 20,
  judgements: 5,
  promptChars: 8_000,
  fields: 20,
  maxFiles: 500,
  maxFileBytes: 200_000,
  maxChars: 50_000,
  maxDepth: 6,
  batchSize: 25,
  maxTokens: 4_096,
  maxMoves: 100,
} as const

export class ReaderError extends Error {
  readonly issues: readonly Issue[]
  constructor(issues: readonly Issue[]) {
    super(`This app cannot be run here:\n${issues.map((i) => `  ${i.path}: ${i.message}`).join('\n')}`)
    this.name = 'ReaderError'
    this.issues = issues
  }
}

const FORBIDDEN_NAMES = new Set([...Object.getOwnPropertyNames(Object.prototype), 'prototype'])
const NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/
/** A plain file name: no folder, no leading dot. */
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,80}$/
const STATE_REF = /^\$\.state\.([A-Za-z_][A-Za-z0-9_]{0,63})$/
export const CONDITION = /^\$\.state\.([A-Za-z_][A-Za-z0-9_]{0,63})\s*(==|!=)\s*(true|false|-?\d+(?:\.\d+)?|'[^'\\]*'|"[^"\\]*")$/

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

export const STEPS = ['parts.documents listDocuments', 'parts.judge_batch judgeBatch', 'parts.report_file writeReport'] as const

const OUTPUTS: Record<(typeof STEPS)[number], readonly string[]> = {
  'parts.documents listDocuments': ['documents', 'skipped', 'truncated'],
  'parts.judge_batch judgeBatch': ['status', 'written', 'settled', 'alreadyDone', 'skipped', 'unanswered', 'failed', 'notAsked', 'failedCalls', 'firstError'],
  'parts.report_file writeReport': ['written', 'answered', 'listed', 'unanswered', 'groups', 'atomic', 'truncated'],
}

/** A key that is a property of every object (`__proto__`, `constructor`) anywhere in the design. */
function forbiddenKeys(v: unknown, path: string, out: Issue[], depth = 0): void {
  if (depth > 30) return void out.push({ path, message: 'is nested too deeply' })
  if (Array.isArray(v)) return v.forEach((x, i) => forbiddenKeys(x, `${path}[${i}]`, out, depth + 1))
  if (!isObj(v)) return
  for (const key of Object.keys(v)) {
    if (FORBIDDEN_NAMES.has(key)) out.push({ path: `${path}.${key}`, message: 'is a name this page does not accept' })
    else forbiddenKeys(v[key], `${path}.${key}`, out, depth + 1)
  }
}

/** Checks a design against the allow-list. Throws `ReaderError` with every problem; gives back the design when there is none. */
export function checkForReader(input: unknown, catalogue: PartCatalogue): AppDesign {
  const issues: Issue[] = []
  const bad = (path: string, message: string): void => void issues.push({ path, message })
  const stop = (): never => {
    throw new ReaderError(issues)
  }
  let text: string
  try {
    text = JSON.stringify(input) ?? ''
  } catch {
    text = ''
  }
  if (!text || !isObj(input)) bad('design', 'is not a design')
  else if (text.length > READER_LIMITS.designChars) bad('design', `is larger than ${READER_LIMITS.designChars} characters`)
  if (issues.length) stop()
  // a plain copy: nothing of the caller's object (getters, prototypes) is read again
  const copy = JSON.parse(text) as Obj
  forbiddenKeys(copy, 'design', issues)
  if (issues.length) stop()
  const valid = validateDesign(copy, catalogue)
  if (!valid.ok) throw new ReaderError(valid.issues)
  const d = valid.design

  /** Every key of `value` is one of `allowed`. */
  const only = (value: unknown, allowed: readonly string[], path: string): void => {
    if (!isObj(value)) return
    for (const key of Object.keys(value)) if (!allowed.includes(key)) bad(`${path}.${key}`, 'is not something a shared app can do')
  }
  const names = (section: unknown, path: string): void => {
    if (isObj(section)) for (const name of Object.keys(section)) if (!NAME.test(name)) bad(`${path}.${name}`, 'is not a plain name')
  }
  const most = (n: number, limit: number, path: string): void => {
    if (n > limit) bad(path, `has more than ${limit}`)
  }

  only(copy, ['design_version', 'identity', 'model', 'settings', 'ports', 'records', 'judgements', 'decisions', 'actions', 'cases', 'exports'], 'design')
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(d.identity.id)) bad('identity.id', 'must be lower-case letters, digits and hyphens')
  for (const section of ['settings', 'ports', 'records', 'judgements', 'decisions', 'actions'] as const) names(copy[section], section)

  for (const [name, port] of Object.entries((d.ports ?? {}) as Record<string, Obj>)) {
    const at = `ports.${name}`
    if (port.kind !== 'folder') bad(`${at}.kind`, 'a shared app reads only a folder of files you add')
    only(port, ['kind', 'root_setting', 'extensions', 'maxFileBytes', 'maxChars', 'maxFiles', 'maxDepth', 'skipFolders', 'exclude'], at)
    for (const key of ['maxFileBytes', 'maxChars', 'maxFiles', 'maxDepth'] as const) {
      if (typeof port[key] === 'number' && port[key] > READER_LIMITS[key]) bad(`${at}.${key}`, `is above ${READER_LIMITS[key]}`)
    }
  }

  const judgements = Object.entries((d.judgements ?? {}) as Record<string, Obj>)
  most(judgements.length, READER_LIMITS.judgements, 'judgements')
  const scalar = (p: Obj, path: string): void => {
    only(p, ['type', 'enum', 'maxLength', 'description'], path)
    if (!['string', 'number', 'integer', 'boolean'].includes(String(p.type))) bad(`${path}.type`, 'is not a kind of value a shared app can keep')
    if (p.enum !== undefined && (p.type !== 'string' || !Array.isArray(p.enum) || !p.enum.length || p.enum.some((x) => typeof x !== 'string'))) bad(`${path}.enum`, 'must be a list of words')
  }
  const object = (p: Obj, path: string): void => {
    const props = isObj(p.properties) ? p.properties : {}
    most(Object.keys(props).length, READER_LIMITS.fields, `${path}.properties`)
    names(props, `${path}.properties`)
    for (const [k, q] of Object.entries(props)) scalar(q as Obj, `${path}.properties.${k}`)
  }
  for (const [name, j] of judgements) {
    const at = `judgements.${name}`
    only(j, ['system', 'source', 'records', 'list_key', 'id_field', 'entry', 'batch_size', 'max_tokens', 'temperature'], at)
    if (String(j.system ?? '').length > READER_LIMITS.promptChars) bad(`${at}.system`, `is longer than ${READER_LIMITS.promptChars} characters`)
    if (typeof j.batch_size === 'number' && j.batch_size > READER_LIMITS.batchSize) bad(`${at}.batch_size`, `is above ${READER_LIMITS.batchSize}`)
    if (typeof j.max_tokens === 'number' && j.max_tokens > READER_LIMITS.maxTokens) bad(`${at}.max_tokens`, `is above ${READER_LIMITS.maxTokens}`)
    for (const key of ['list_key', 'id_field'] as const) if (!NAME.test(String(j[key]))) bad(`${at}.${key}`, 'is not a plain name')
    const entry = (isObj(j.entry) ? j.entry : {}) as Obj
    only(entry, ['type', 'required', 'properties', 'additionalProperties'], `${at}.entry`)
    const props = isObj(entry.properties) ? entry.properties : {}
    most(Object.keys(props).length, READER_LIMITS.fields, `${at}.entry.properties`)
    names(props, `${at}.entry.properties`)
    for (const [k, raw] of Object.entries(props)) {
      const p = raw as Obj
      const path = `${at}.entry.properties.${k}`
      if (p.type === 'object') {
        only(p, ['type', 'required', 'properties', 'additionalProperties', 'description'], path)
        object(p, path)
      } else if (p.type === 'array') {
        only(p, ['type', 'items', 'maxItems', 'description'], path)
        const items = (isObj(p.items) ? p.items : {}) as Obj
        if (items.type !== 'object') bad(`${path}.items.type`, 'must be an object')
        only(items, ['type', 'required', 'properties', 'additionalProperties'], `${path}.items`)
        object(items, `${path}.items`)
      } else scalar(p, path)
    }
  }
  const usedRecords = judgements.map(([, j]) => String(j.records))
  if (new Set(usedRecords).size !== usedRecords.length) bad('records', 'two judgements keep their answers in one place')

  const decisions = (d.decisions ?? {}) as Record<string, Obj>
  for (const [name, dec] of Object.entries(decisions)) {
    const at = `decisions.${name}`
    if (dec.operation === 'move') {
      only(dec, ['part', 'operation', 'needs', 'port', 'fingerprint', 'maxMoves', 'retain', 'plan'], at)
      if (dec.fingerprint !== undefined && dec.fingerprint !== 'text') bad(`${at}.fingerprint`, 'only text files can be moved')
      if (typeof dec.maxMoves === 'number' && dec.maxMoves > READER_LIMITS.maxMoves) bad(`${at}.maxMoves`, `is above ${READER_LIMITS.maxMoves}`)
      const to = String((dec.plan as Obj | undefined)?.to ?? '')
      if (!/^([A-Za-z0-9][A-Za-z0-9 _-]{0,40}\/){1,3}\{id\}$/.test(to)) bad(`${at}.plan.to`, 'must be a folder inside your files followed by {id}')
    } else if (dec.operation === 'undo') only(dec, ['part', 'operation', 'needs', 'of'], at)
    else bad(`${at}.operation`, 'a shared app can only move files and undo it')
    if (dec.needs !== 'approval') bad(`${at}.needs`, 'every change to your files needs your approval')
  }

  for (const [name, setting] of Object.entries((d.settings ?? {}) as Record<string, Obj>)) {
    if (setting.secret && name !== d.model?.key_setting) bad(`settings.${name}`, 'a shared app may ask for no secret but your model key')
  }

  const actions = Object.entries(d.actions)
  most(actions.length, READER_LIMITS.actions, 'actions')
  for (const [name, action] of actions) {
    const at = `actions.${name}`
    only(action, ['description', 'stop', 'flow', 'decision', 'returns'], at)
    const nodes = action.flow.nodes as unknown as Obj[]
    const edges = action.flow.edges as unknown as Obj[]
    most(nodes.length, READER_LIMITS.nodes, `${at}.flow.nodes`)
    if (nodes.filter((n) => n.type === 'input').length !== 1 || nodes.filter((n) => n.type === 'output').length !== 1) bad(`${at}.flow.nodes`, 'an action has one start and one finish')
    for (const e of edges) if (e.type !== 'direct') bad(`${at}.flow.edges`, 'only straight connections are read')
    for (const [i, n] of nodes.entries()) {
      const where = `${at}.flow.nodes[${i}]`
      if (n.type === 'registered_node') {
        const step = `${String(n.node_id)} ${String((n.config as Obj | undefined)?.operation)}` as (typeof STEPS)[number]
        if (!STEPS.includes(step)) bad(where, 'is not a step a shared app can run')
        else {
          for (const [field, key] of Object.entries((n.output_map ?? {}) as Obj)) {
            if (!OUTPUTS[step].includes(field) || !NAME.test(String(key))) bad(`${where}.output_map.${field}`, 'is not something this step gives')
          }
          if (step === 'parts.report_file writeReport') checkReport(d, (n.config ?? {}) as Obj, `${where}.config`, bad)
        }
      } else if (n.type === 'transform') {
        for (const pair of (n.mapping ?? []) as Obj[]) if (!STATE_REF.test(String(pair.from)) || !STATE_REF.test(String(pair.to))) bad(`${where}.mapping`, 'may only copy one value to another')
      } else if (n.type === 'condition') {
        const branches = (n.branches ?? []) as { condition?: { expr?: string } }[]
        if (branches.length !== 1 || !CONDITION.test(branches[0]!.condition?.expr ?? '') || typeof n.default_target !== 'string') bad(where, 'may only be one comparison with a fixed value')
      } else if (n.type !== 'input' && n.type !== 'output') bad(`${where}.type`, 'is not a step a shared app can run')
    }
    if (hasCycle(nodes, edges)) bad(`${at}.flow`, 'goes round in a circle')
  }

  if (d.model) {
    if (!d.model.backends.some((b) => READER_BACKENDS.includes(b))) bad('model.backends', `a shared app runs with ${READER_BACKENDS.join(' or ')}`)
  }
  if (issues.length) stop()
  return d
}

/** A report goes into a folder the app already reads, under a plain file name. */
function checkReport(d: AppDesign, config: Obj, path: string, bad: (path: string, message: string) => void): void {
  const roots = Object.values((d.ports ?? {}) as Record<string, Obj>).map((p) => p.root_setting)
  if (!roots.includes(config.folder_setting)) bad(`${path}.folder_setting`, 'a report is written among your own files only')
  const file = (d.settings as Record<string, Obj>)[String(config.file_setting)]?.default
  if (typeof file !== 'string' || !FILE_NAME.test(file) || !/\.(md|txt)$/.test(file)) bad(`${path}.file_setting`, 'needs a plain file name ending in .md or .txt')
}

function hasCycle(nodes: Obj[], edges: Obj[]): boolean {
  const next = new Map<unknown, unknown[]>()
  for (const e of edges) next.set(e.from, [...(next.get(e.from) ?? []), e.to])
  for (const n of nodes) if (n.type === 'condition') next.set(n.id, [(n.branches as Obj[] | undefined)?.[0]?.target, n.default_target])
  const done = new Set<unknown>()
  const open = new Set<unknown>()
  const visit = (id: unknown): boolean => {
    if (open.has(id)) return true
    if (done.has(id)) return false
    open.add(id)
    const looped = (next.get(id) ?? []).some(visit)
    open.delete(id)
    done.add(id)
    return looped
  }
  return nodes.some((n) => visit(n.id))
}
