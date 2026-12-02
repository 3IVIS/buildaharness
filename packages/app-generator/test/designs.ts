// Designs the tests start from: the document app's, and small variations of it.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { CaseFile } from '../src/index.js'
import { REFERENCE, REFERENCE_DESIGN } from './support.js'

export type Design = Record<string, any>

/** The document app's design, fresh for each use. */
export const documentDesign = (): Design => JSON.parse(readFileSync(REFERENCE_DESIGN, 'utf8'))

/** The document app's cases, as the generator is given them. */
export const documentCases = (): CaseFile[] =>
  readdirSync(join(REFERENCE, 'cases'))
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((name) => ({ name, text: readFileSync(join(REFERENCE, 'cases', name), 'utf8') }))

/** An app that only lists the files of a folder: no model, no decision, no case. */
export function listOnlyDesign(): Design {
  const d = documentDesign()
  const list = d.actions.list
  return {
    design_version: '0.1',
    identity: { id: 'lister', name: 'Lister', version: '1.2.3', envPrefix: 'LISTER' },
    settings: { dir: { type: 'string', env: 'LISTER_DIR', help: 'The folder to list.' }, shout: { type: 'boolean' }, tags: { type: 'list', default: ['a', 'b'] } },
    ports: { files: { kind: 'folder', root_setting: 'dir', extensions: ['.txt'], maxFileBytes: 1000 } },
    actions: { list: { ...list, flow: JSON.parse(JSON.stringify(list.flow).replaceAll('"docs"', '"files"')) } },
  }
}

/**
 * The document app with nearly every option the format has turned to something else: a byte fingerprint, protected folders, a
 * keep count, concurrency, optional fields of every type in the answer, an excluded name, more settings, a copy and an if/else in
 * the flow, and an input of each type. It has no cases.
 */
export function kitchenSinkDesign(): Design {
  const d = documentDesign()
  delete d.cases
  d.settings.ignore = { type: 'list', default: ['tmp'] }
  d.settings.verbose = { type: 'boolean' }
  d.settings.limit = { type: 'positive', integer: true, default: 3, env: 'DOCTRIAGE_LIMIT' }
  Object.assign(d.ports.docs, { exclude: ['private', 'taxes.txt'], includeHidden: false, maxHtmlChars: 5000, maxEntriesPerFolder: 50 })
  const j = d.judgements.needs_action
  delete j.batch_size
  delete j.max_tokens
  delete j.temperature
  j.concurrency = 2
  Object.assign(j.entry.properties, { priority: { type: 'string', enum: ['low', 'high'] }, score: { type: 'number' }, urgent: { type: 'boolean' }, rank: { type: 'integer' } })
  Object.assign(d.decisions.move, { fingerprint: 'bytes', protectedFolders: ['keep'], retain: 5 })
  const flow = d.actions.review.flow
  Object.assign(flow.state_schema.properties, { quick: { type: 'boolean' }, label: { type: 'string' }, limit: { type: 'number' }, mode: { type: 'string' }, recheck: { type: 'boolean' } })
  const input = flow.nodes.find((n: any) => n.id === 'start')
  input.output_schema.properties = {
    again: { type: 'boolean' },
    quick: { type: 'boolean' },
    label: { type: 'string' },
    limit: { type: 'integer' },
    mode: { type: 'string', enum: ['fast', 'slow'] },
  }
  input.output_schema.required = ['mode']
  const judge = flow.nodes.find((n: any) => n.id === 'judge')
  judge.input_map.again = '$.state.recheck'
  flow.nodes.splice(
    flow.nodes.findIndex((n: any) => n.id === 'judge'),
    0,
    { id: 'copy', type: 'transform', mode: 'mapping', mapping: [{ from: '$.state.again', to: '$.state.recheck' }] },
    { id: 'gate', type: 'condition', branches: [{ condition: { type: 'expr', expr: '$.state.quick == true' }, target: 'done' }], default_target: 'judge' },
  )
  flow.edges = [
    { type: 'direct', from: 'start', to: 'list' },
    { type: 'direct', from: 'list', to: 'copy' },
    { type: 'direct', from: 'copy', to: 'gate' },
    { type: 'direct', from: 'judge', to: 'done' },
  ]
  d.actions.review.returns = ['skippedPaths', 'truncated', 'label', 'limit', 'mode', 'quick']
  return d
}

/** The document app with a length-limited summary and a list of {what, owner, due?} in each answer: the nested entry of a meeting digest. */
export function nestedEntryDesign(): Design {
  const d = documentDesign()
  delete d.cases
  const entry = d.judgements.needs_action.entry
  Object.assign(entry.properties, {
    summary: { type: 'string', maxLength: 200 },
    items: { type: 'array', maxItems: 5, items: { type: 'object', properties: { what: { type: 'string' }, owner: { type: 'string' }, due: { type: 'string', maxLength: 30 } }, required: ['what', 'owner'], additionalProperties: false } },
  })
  entry.required = [...(entry.required ?? []), 'summary', 'items']
  return d
}
