// What a design's `changes` section becomes: typed changes to a list of records that a model proposes from a message, under chat modes.
// Composed from `parts.chat_mode` (does this message change anything), `parts.ask_and_apply` (ask, check, ask once more),
// `parts.operation_batch` (all or none, preview, undo) and `parts.change_log`. A design without the section gets nothing.
import type { AppDesign } from '@buildaharness/flow-spec/design'
import { Lines, longString, str } from './text.js'
import { assemble, KIT, lit, RT, type, value, type SectionFile } from './section-support.js'

type Changes = NonNullable<AppDesign['changes']>
type Fields = Changes['fields']

const TS = { string: 'string', number: 'number', boolean: 'boolean' } as const
const FIRST = { string: 'a', number: 1, boolean: true } as const
const SECOND = { string: 'b', number: 2, boolean: false } as const

function changesFile(c: Changes, header: string): string {
  const code = new Lines()
  const names = Object.keys(c.fields)
  code.push(
    `export interface ChangeItem {\n${names.map((n) => `  ${n}${c.fields[n]!.optional ? '?' : ''}: ${TS[c.fields[n]!.type]}`).join('\n')}\n}`,
    '',
    `export interface ChangeOp {\n  op: ${c.operations.map(str).join(' | ')}\n  id: string\n  fields?: Partial<ChangeItem>\n}`,
    '',
    `const NOUN = ${str(c.noun)}`,
    `const OPERATIONS: readonly string[] = ${lit(c.operations)}`,
    `const FIELDS: Record<string, { type: 'string' | 'number' | 'boolean'; optional?: boolean }> = ${lit(c.fields)}`,
    "const VERBS = { add: 'Added', edit: 'Changed', remove: 'Removed' } as const",
    '',
    '/** What the model is asked for when a message may change the records. */',
    `const SYSTEM =\n  ${longString(c.system, '  ')}`,
    '',
    '/** How a message is read in Auto mode: the answer is `{ "intent": "change" | "suggest" | "question" }`. */',
    `const READING =\n  ${longString(c.reading, '  ')}`,
    '',
    "const READING_SCHEMA = { type: 'object', properties: { intent: { type: 'string', enum: ['change', 'suggest', 'question'] } }, required: ['intent'], additionalProperties: false }",
    "const SCHEMA = {\n  type: 'object',\n  properties: { operations: { type: 'array', items: { type: 'object', properties: { op: { type: 'string', enum: [...OPERATIONS] }, id: { type: 'string' }, fields: { type: 'object' } }, required: ['op', 'id'] } } },\n  required: ['operations'],\n}",
    "const OUTCOMES: Record<string, ChatOutcome> = { change: 'apply', suggest: 'propose', question: 'answer' }",
    '',
    'const isObject = (x: unknown): x is Record<string, unknown> => typeof x === \'object\' && x !== null && !Array.isArray(x)',
    'const own = (o: object, key: string): boolean => Object.prototype.hasOwnProperty.call(o, key)',
    '',
    '/** Why one operation cannot be made; nothing when it was made on the draft. */',
  )
  code.block('function applyOp(draft: BatchDraft<ChangeItem>, { id, fields = {}, ...change }: ChangeOp): string | undefined {', () => {
    code.push(
      'const op: string = change.op',
      'if (!OPERATIONS.includes(op)) return `"${op}" is not an operation here`',
      "if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id)) return `\"${id}\" is not a usable id (letters, digits, - and _)`",
      'const current = draft.get(id)',
      "if (op === 'add' && current !== undefined) return `there is already a ${NOUN} \"${id}\"`",
      "if (op !== 'add' && current === undefined) return `there is no ${NOUN} \"${id}\"`",
      "if (op === 'remove') return void draft.delete(id)",
    )
    code.block('for (const [key, v] of Object.entries(fields)) {', () => {
      code.push('if (!own(FIELDS, key)) return `a ${NOUN} has no field "${key}"`', 'if (typeof v !== FIELDS[key]!.type) return `"${key}" must be a ${FIELDS[key]!.type}`')
    }, '}')
    code.push(
      "if (op === 'edit' && Object.keys(fields).length === 0) return `nothing to change in \"${id}\"`",
      'const next: Record<string, unknown> = { ...current, ...fields }',
      'const missing = Object.keys(FIELDS).filter((key) => !FIELDS[key]!.optional && !own(next, key))',
      'if (missing.length > 0) return `a ${NOUN} needs ${missing.join(\', \')}`',
      'draft.set(id, next as unknown as ChangeItem)',
    )
  }, '}')
  code.blank()
  code.block('function readAnswer(parsed: unknown): { operations: ChangeOp[] } | undefined {', () => {
    code.push(
      'if (!isObject(parsed) || !Array.isArray(parsed.operations)) return undefined',
      "const usable = parsed.operations.every((o) => isObject(o) && typeof o.op === 'string' && typeof o.id === 'string' && (o.fields === undefined || isObject(o.fields)))",
      'return usable ? { operations: parsed.operations as ChangeOp[] } : undefined',
    )
  }, '}')
  code.blank()
  code.push('/** The records and the changes to them. Nothing a model says changes a record except through a checked, undoable batch. */')
  code.block('export function createRecordChanges(ports: { memory: MemoryAdapter; client: ILLMClient }) {', () => {
    code.push("const KEY = 'changes:items'", 'const all = async (): Promise<Record<string, ChangeItem>> => ({ ...((await ports.memory.get(KEY)) as Record<string, ChangeItem> | undefined) })')
    code.block('const subject: Subject<ChangeItem> = {', () => {
      code.push('read: async (id) => {', '  const items = await all()', '  return own(items, id) ? items[id]! : null', '},')
      code.block('write: async (changes) => {', () => {
        code.push('const items = await all()')
        code.block('for (const change of changes) {', () => code.push('if (change.to === null) delete items[change.id]', 'else items[change.id] = change.to'), '}')
        code.push('await ports.memory.set(KEY, items)', 'return changes.map((change) => ({ id: change.id }))')
      }, '},')
      code.push('same: (a, b) => a === b || (a !== null && b !== null && Object.keys(FIELDS).every((key) => (a as unknown as Record<string, unknown>)[key] === (b as unknown as Record<string, unknown>)[key])),')
    }, '}')
    code.push(
      "const log = createChangeLog<ChangeItem>({ kind: 'record_change', subject, store: adapterLogStore(ports.memory, { prefix: 'changes:log:', retain: 50 }) })",
      'const batch = createOperationBatch<ChangeItem, ChangeOp>({ log, read: async () => ({ items: Object.entries(await all()).map(([id, state]) => ({ id, state })) }), rules: { apply: applyOp } })',
      "const change = { label: `Change ${NOUN} records`, describe: (ops: readonly ChangeOp[]) => `${ops.map((o) => `${VERBS[o.op]} ${NOUN} ${o.id}`).join('; ')}.` }",
    )
    code.block('return {', () => {
      code.push("items: all,", "/** The person's own edit: not through a model, and not in the change log. */", 'put: async (id: string, item: ChangeItem): Promise<void> => subject.write([{ id, to: item }]).then(() => undefined),')
      code.push("/** `answer`: nothing is changed, and replying is the app's. Otherwise what was asked, proposed or changed. */")
      code.block("async ask(message: string, mode: ChatModeId = 'auto') {", () => {
        code.block('const route = await routeChatMode<{ intent: string }>({', () => {
          code.push('mode,')
          code.block('read: async () => {', () => {
            code.push("const read = await askChecked<{ intent: string }>({ client: ports.client, callType: 'change_reading', system: READING, input: message, schema: READING_SCHEMA, read: (p) => (isObject(p) && typeof p.intent === 'string' ? { intent: p.intent } : undefined) })", 'return read.ok ? read.answer : undefined')
          }, '},')
          code.push('outcomeOf: (reading) => OUTCOMES[reading.intent],')
        }, '})')
        code.push("if (route?.outcome !== 'apply' && route?.outcome !== 'propose') return { status: 'answer' as const }")
        code.block('return askForChanges<{ operations: ChangeOp[] }, ChangeOp, ChangeItem>({', () => {
          code.push(
            'client: ports.client,', "callType: 'record_change',", 'system: `${SYSTEM}\\n\\n${UNTRUSTED_CONTENT_PROMPT}`,',
            'input: { request: message, records: wrapUntrusted(JSON.stringify(await all())) },', 'schema: SCHEMA,', 'read: readAnswer,',
            'operations: (answer) => answer.operations,', 'batch,', "mode: route.outcome === 'apply' ? 'apply' : 'propose',", '...change,',
          )
        }, '})')
      }, '},')
      code.push('/** A yes to a proposal. A record changed since then makes it `stale`, and nothing is changed. */', 'accept: (proposal: ChangeProposal<ChangeOp, ChangeItem>) => applyProposal(batch, proposal, change),', 'undo: (actionId: string) => batch.undo(actionId),')
    }, '}')
  }, '}')
  return assemble(header, code.toString(), [
    ...['adapterLogStore', 'applyProposal', 'askChecked', 'askForChanges', 'createChangeLog', 'createOperationBatch', 'routeChatMode', 'UNTRUSTED_CONTENT_PROMPT', 'wrapUntrusted'].map((n) => value(RT, n)),
    ...['BatchDraft', 'ChangeProposal', 'ChatModeId', 'ChatOutcome', 'ILLMClient', 'MemoryAdapter', 'Subject'].map((n) => type(RT, n)),
  ])
}

const sample = (fields: Fields, from: typeof FIRST | typeof SECOND): Record<string, unknown> => Object.fromEntries(Object.entries(fields).map(([n, f]) => [n, from[f.type]]))

function changesTestFile(c: Changes, header: string): string {
  const op = c.operations[0]!
  const before = sample(c.fields, FIRST)
  const after = sample(c.fields, SECOND)
  const one = op === 'add' ? { op, id: 'two', fields: after } : op === 'edit' ? { op, id: 'one', fields: after } : { op, id: 'one' }
  const changed = op === 'add' ? { one: before, two: after } : op === 'edit' ? { one: after } : {}
  const code = new Lines()
  code.push(
    `const ONE = ${lit(before)}`,
    `const OP = ${lit(one)}`,
    `const CHANGED = ${lit(changed)}`,
    '',
    'async function setup(reply: unknown) {',
    '  const llm = scriptedModel(() => ({ json: reply }))',
    '  const changes = createRecordChanges({ memory: new InMemoryAdapter(), client: llm })',
    "  await changes.put('one', ONE)",
    '  return { llm, changes }',
    '}',
    '',
  )
  code.block("describe('record changes', () => {", () => {
    code.block("it('changes nothing and asks no model when only an answer is wanted', async () => {", () => {
      code.push('const { llm, changes } = await setup({ operations: [OP] })', "expect(await changes.ask('x', 'answer')).toEqual({ status: 'answer' })", 'expect(llm.calls).toHaveLength(0)', 'expect(await changes.items()).toEqual({ one: ONE })')
    }, '})')
    code.block("it('applies in change mode, and undo restores', async () => {", () => {
      code.push("const { changes } = await setup({ operations: [OP] })", "const done = await changes.ask('x', 'change')", "if (done.status !== 'applied') throw new Error(done.status)", 'expect(await changes.items()).toEqual(CHANGED)', 'await changes.undo(done.record.actionId)', 'expect(await changes.items()).toEqual({ one: ONE })')
    }, '})')
    code.block("it('holds a suggestion until it is accepted', async () => {", () => {
      code.push("const { changes } = await setup({ operations: [OP] })", "const held = await changes.ask('x', 'suggest')", "if (held.status !== 'proposed') throw new Error(held.status)", 'expect(await changes.items()).toEqual({ one: ONE })', "expect(await changes.accept(held.proposal)).toMatchObject({ status: 'applied' })", 'expect(await changes.items()).toEqual(CHANGED)')
    }, '})')
    code.block("it('refuses the whole batch for one bad operation, after asking once more', async () => {", () => {
      code.push("const { llm, changes } = await setup({ operations: [OP, { ...OP, id: 'not an id' }] })", "expect(await changes.ask('x', 'change')).toMatchObject({ status: 'rejected' })", 'expect(llm.calls).toHaveLength(2)', 'expect(await changes.items()).toEqual({ one: ONE })')
    }, '})')
    code.block("it('in auto mode leaves a question alone', async () => {", () => {
      code.push("const { llm, changes } = await setup({ intent: 'question' })", "expect(await changes.ask('x')).toEqual({ status: 'answer' })", 'expect(llm.calls).toHaveLength(1)')
    }, '})')
  }, '})')
  return assemble(header, code.toString(), [
    value('../src/record-changes.js', 'createRecordChanges'), value(RT, 'InMemoryAdapter'), value(KIT, 'scriptedModel'), value('vitest', 'describe'), value('vitest', 'expect'), value('vitest', 'it'),
  ])
}

/** The files of a design's `changes`; none for a design without. */
export function recordChangeFiles(d: AppDesign, header: string): SectionFile[] {
  if (!d.changes) return []
  return [
    { path: 'src/record-changes.ts', content: changesFile(d.changes, header) },
    { path: 'test/record-changes.test.ts', content: changesTestFile(d.changes, header) },
  ]
}
