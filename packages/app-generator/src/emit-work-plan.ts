// What a design's `work_plan` section becomes: a tree of items with dependencies and a schedule, changed only through checked, undoable
// batches. Composed from `parts.work_tree`, `link_graph`, `schedule`, `tree_exchange`, `operation_batch`, `change_log`, `ask_and_apply`
// and `chat_mode`. A design without the section gets nothing.
import type { AppDesign } from '@buildaharness/flow-spec/design'
import { longString, str } from './text.js'
import { assemble, KIT, lit, RT, type, value, type SectionFile } from './section-support.js'

type WorkPlan = NonNullable<AppDesign['work_plan']>

/** The generated module after its constants. It holds no backtick and no `${`, so it can be written here as it is. */
const BODY = String.raw`
export interface PlanItem {
  title: string
  parentId?: string
  order: number
  /** Working days; 0 is a milestone. */
  duration?: number
  notBefore?: string
  due?: string
  finished?: boolean
  /** The ids of the items that must be finished before this one. */
  after?: string[]
}

export type PlanRow = PlanItem & { id: string }

export interface PlanOp {
  op: 'add' | 'edit' | 'move' | 'remove' | 'depend' | 'undepend'
  id: string
  title?: string
  /** For add and move: the parent; the top level when absent. */
  under?: string
  /** For add and move: the place among the new siblings; the end when absent. */
  index?: number
  /** For depend and undepend: the item that comes before. */
  after?: string
  duration?: number
  notBefore?: string
  due?: string
  finished?: boolean
}

const OPERATIONS = ['add', 'edit', 'move', 'remove', 'depend', 'undepend']
const FIELDS = { title: 'string', duration: 'number', notBefore: 'string', due: 'string', finished: 'boolean' } as const
const SCOPE = { kind: 'work_plan', type: 'item' }
/** Only to check dates and durations: without a project start no date is applied. */
const ANY_DAY = '2000-01-03'

const READING_SCHEMA = { type: 'object', properties: { intent: { type: 'string', enum: ['change', 'suggest', 'question'] } }, required: ['intent'], additionalProperties: false }
const SCHEMA = {
  type: 'object',
  properties: {
    operations: {
      type: 'array',
      items: {
        type: 'object',
        properties: { op: { type: 'string', enum: OPERATIONS }, id: { type: 'string' }, title: { type: 'string' }, under: { type: 'string' }, index: { type: 'number' }, after: { type: 'string' }, duration: { type: 'number' }, notBefore: { type: 'string' }, due: { type: 'string' }, finished: { type: 'boolean' } },
        required: ['op', 'id'],
      },
    },
  },
  required: ['operations'],
}
const OUTCOMES: Record<string, ChatOutcome> = { change: 'apply', suggest: 'propose', question: 'answer' }

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)

const rowsOf = (items: Record<string, PlanItem>): PlanRow[] => Object.entries(items).map(([id, item]) => ({ ...item, id }))
const linksOf = (rows: readonly PlanRow[]): GraphLink[] =>
  rows.flatMap((row) => (row.after ?? []).map((before) => ({ id: before + '>' + row.id, kind: SCOPE.kind, from: { type: SCOPE.type, id: before }, to: { type: SCOPE.type, id: row.id }, origin: 'plan' })))

function scheduleOf(rows: readonly PlanRow[], today: string, projectStart?: string) {
  return scheduleTree(rows, linksOf(rows), SCOPE, { task: (item) => item, today, calendar: CALENDAR, ...(projectStart !== undefined && { projectStart }) })
}

const draftRows = (draft: BatchDraft<PlanItem>): PlanRow[] => draft.ids().map((id) => ({ ...draft.get(id)!, id }))

/** Writes back the rows of a changed tree that differ from the draft. */
function keep(draft: BatchDraft<PlanItem>, rows: readonly PlanRow[]): void {
  for (const { id, ...item } of rows) if (canonicalJson(draft.get(id) ?? null) !== canonicalJson(item)) draft.set(id, item)
}

/** Why one operation cannot be made; nothing when it was made on the draft. */
function applyOp(draft: BatchDraft<PlanItem>, change: PlanOp): string | void {
  const { id } = change
  if (!OPERATIONS.includes(change.op)) return '"' + change.op + '" is not an operation here'
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id)) return '"' + id + '" is not a usable id (letters, digits, - and _)'
  const given: Record<string, unknown> = {}
  for (const [key, kind] of Object.entries(FIELDS)) {
    const v = (change as unknown as Record<string, unknown>)[key]
    if (v === undefined) continue
    if (typeof v !== kind) return '"' + key + '" must be a ' + kind
    given[key] = v
  }
  const rows = draftRows(draft)
  const place = { ...(change.under !== undefined && { parentId: change.under }), ...(change.index !== undefined && { index: change.index }) }
  if (change.op === 'add') {
    if (!given.title) return 'a ' + NOUN + ' needs a title'
    const added = addTreeItem<PlanRow>(rows, { ...(given as unknown as PlanRow), id, order: 0 }, place)
    return added.ok ? keep(draft, added.items) : 'cannot add "' + id + '": ' + added.reason
  }
  const current = draft.get(id)
  if (!current) return 'there is no ' + NOUN + ' "' + id + '"'
  if (change.op === 'edit') return Object.keys(given).length === 0 ? 'nothing to change in "' + id + '"' : draft.set(id, { ...current, ...(given as Partial<PlanItem>) })
  if (change.op === 'move') {
    const moved = moveTreeItem(rows, id, place)
    return moved.ok ? keep(draft, moved.items) : 'cannot move "' + id + '": ' + moved.reason
  }
  if (change.op === 'remove') {
    const removed = removeTreeItem(rows, id)
    if (!removed.ok) return 'cannot remove "' + id + '": ' + removed.reason
    for (const gone of removed.removed) draft.delete(gone)
    return keep(draft, removed.items.map((row) => (row.after ? { ...row, after: row.after.filter((a) => !removed.removed.includes(a)) } : row)))
  }
  const before = change.after
  if (before === undefined) return change.op + ' needs "after"'
  const has = (current.after ?? []).includes(before)
  if (change.op === 'undepend') return has ? draft.set(id, { ...current, after: current.after!.filter((a) => a !== before) }) : '"' + id + '" does not wait for "' + before + '"'
  if (has) return '"' + id + '" already waits for "' + before + '"'
  const check = checkDependency(rows, linksOf(rows), SCOPE, before, id)
  return check.ok ? draft.set(id, { ...current, after: [...(current.after ?? []), before] }) : '"' + id + '" cannot wait for "' + before + '": ' + check.reason
}

/** What is wrong with the whole result: a move can make a circle, and a date or duration can be unreadable. */
function problems(draft: BatchDraft<PlanItem>): string[] {
  const result = scheduleOf(draftRows(draft), ANY_DAY)
  return result.ok ? [] : [result.reason + (result.id === undefined ? '' : ' at "' + result.id + '"')]
}

function readAnswer(parsed: unknown): { operations: PlanOp[] } | undefined {
  if (!isObject(parsed) || !Array.isArray(parsed.operations)) return undefined
  return parsed.operations.every((o) => isObject(o) && typeof o.op === 'string' && typeof o.id === 'string') ? { operations: parsed.operations as unknown as PlanOp[] } : undefined
}

/** A batch of several items is applied without a second question: it can be undone whole. */
const CHANGE = { label: 'Change the plan', confirmed: true, describe: (ops: readonly PlanOp[]) => ops.map((o) => o.op + ' ' + NOUN + ' ' + o.id).join('; ') + '.' }

/** The plan and the changes to it. Nothing changes it except a checked batch that can be undone. */
export function createWorkPlan(ports: { memory: MemoryAdapter; client: ILLMClient }) {
  const KEY = 'work_plan:items'
  const all = async (): Promise<Record<string, PlanItem>> => ({ ...((await ports.memory.get(KEY)) as Record<string, PlanItem> | undefined) })
  const subject: Subject<PlanItem> = {
    read: async (id) => (await all())[id] ?? null,
    write: async (changes) => {
      const items = await all()
      for (const change of changes) {
        if (change.to === null) delete items[change.id]
        else items[change.id] = change.to
      }
      await ports.memory.set(KEY, items)
      return changes.map((change) => ({ id: change.id }))
    },
    same: (a, b) => canonicalJson(a) === canonicalJson(b),
  }
  const log = createChangeLog<PlanItem>({ kind: 'work_plan', subject, store: adapterLogStore(ports.memory, { prefix: 'work_plan:log:', retain: 50 }) })
  const batch = createOperationBatch<PlanItem, PlanOp>({ log, read: async () => ({ items: Object.entries(await all()).map(([id, state]) => ({ id, state })) }), rules: { apply: applyOp, validate: problems } })

  /** The person's own changes: no model, the same checks, all or none. */
  async function change(ops: readonly PlanOp[]) {
    const preview = await batch.preview(ops)
    if (preview.status !== 'ready') return preview
    return batch.apply(preview, CHANGE)
  }

  const items = async (): Promise<PlanRow[]> => flattenTree(rowsOf(await all())).map((entry) => entry.item)

  return {
    items,
    change,
    /** Numbers in the tree, dates, the critical path and what can be started; dates only with a project start. */
    async plan(today: string, projectStart?: string) {
      const rows = await items()
      return { numbers: numberTree(rows), schedule: scheduleOf(rows, today, projectStart) }
    },
    /** 'answer': nothing is changed, and replying is the app's. Otherwise what was asked, proposed or changed. */
    async ask(message: string, mode: ChatModeId = 'auto') {
      const route = await routeChatMode<{ intent: string }>({
        mode,
        read: async () => {
          const read = await askChecked<{ intent: string }>({ client: ports.client, callType: 'work_plan_reading', system: READING, input: message, schema: READING_SCHEMA, read: (p) => (isObject(p) && typeof p.intent === 'string' ? { intent: p.intent } : undefined) })
          return read.ok ? read.answer : undefined
        },
        outcomeOf: (reading) => OUTCOMES[reading.intent],
      })
      if (route?.outcome !== 'apply' && route?.outcome !== 'propose') return { status: 'answer' as const }
      return askForChanges<{ operations: PlanOp[] }, PlanOp, PlanItem>({
        client: ports.client,
        callType: 'work_plan_change',
        system: SYSTEM + '\n\n' + UNTRUSTED_CONTENT_PROMPT,
        input: { request: message, plan: wrapUntrusted(JSON.stringify(await items())) },
        schema: SCHEMA,
        read: readAnswer,
        operations: (answer) => answer.operations,
        batch,
        mode: route.outcome === 'apply' ? 'apply' : 'propose',
        ...CHANGE,
      })
    },
    /** A yes to a proposal. A plan changed since then makes it 'stale', and nothing is changed. */
    accept: (proposal: ChangeProposal<PlanOp, PlanItem>) => applyProposal(batch, proposal, CHANGE),
    /** The newest change, all of it or none. */
    undo: () => undoLatestWhole(log),
    /** A Markdown list that importMarkdown reads back. */
    async exportMarkdown(): Promise<string> {
      const entries = flattenTree(rowsOf(await all())).map(({ item, depth }) => {
        const fields: { key: string; value: string }[] = [{ key: 'id', value: item.id }]
        if (item.duration !== undefined) fields.push({ key: 'duration', value: String(item.duration) })
        if (item.notBefore !== undefined) fields.push({ key: 'not before', value: item.notBefore })
        if (item.due !== undefined) fields.push({ key: 'due', value: item.due })
        for (const before of item.after ?? []) fields.push({ key: 'after', value: before })
        return { title: item.title, depth, checked: item.finished === true, fields }
      })
      return writeMarkdownList({ header: [], entries })
    },
    /** Adds the items of a list beside what is there, as one change. An id already taken is replaced. */
    async importMarkdown(text: string) {
      const list = readMarkdownList(text, { header: [], item: ['id', 'duration', 'not before', 'due', 'after'], text: 'note' })
      if (!list.ok) return { status: 'unreadable' as const, line: list.line, reason: list.reason }
      const wanted = list.entries.map((entry, i) => entry.fields.find((f) => f.key === 'id')?.value ?? 'item-' + (i + 1))
      if (new Set(wanted).size !== wanted.length) return { status: 'unreadable' as const, line: 0, reason: 'duplicate_id' as const }
      let n = 0
      const ids = freshIds(wanted, Object.keys(await all()), (used) => {
        let id: string
        do id = 'item-' + ++n
        while (used.includes(id))
        return id
      })
      const places = treeFromDepths(list.entries.map((e) => e.depth), wanted.map((id) => ids.get(id)!))
      const adds: PlanOp[] = []
      const waits: PlanOp[] = []
      list.entries.forEach((entry, i) => {
        const { id, parentId } = places[i]!
        const field = (key: string) => entry.fields.find((f) => f.key === key)?.value
        const duration = field('duration')
        const notBefore = field('not before')
        const due = field('due')
        adds.push({ op: 'add', id, title: entry.title, ...(parentId !== undefined && { under: parentId }), ...(duration !== undefined && { duration: Number(duration) }), ...(notBefore !== undefined && { notBefore }), ...(due !== undefined && { due }), ...(entry.checked && { finished: true }) })
        for (const f of entry.fields) if (f.key === 'after') waits.push({ op: 'depend', id, after: ids.get(f.value) ?? f.value })
      })
      return change([...adds, ...waits])
    },
    /** For a spreadsheet; the dates are those of plan(). */
    async exportCsv(today: string, projectStart?: string): Promise<string> {
      const rows = await items()
      const numbers = numberTree(rows)
      const result = scheduleOf(rows, today, projectStart)
      return writeCsv(
        ['number', 'title', 'duration', 'start', 'finish'],
        rows.map((row) => [numbers[row.id], row.title, row.duration, result.ok ? result.tasks[row.id]?.start : undefined, result.ok ? result.tasks[row.id]?.finish : undefined]),
      )
    },
  }
}
`

function planFile(p: WorkPlan, header: string): string {
  const calendar = { workingDays: p.working_days ?? [1, 2, 3, 4, 5], ...(p.holidays && { holidays: p.holidays }) }
  const code = [
    'const NOUN = ' + str(p.noun),
    'const CALENDAR: WorkingCalendar = ' + lit(calendar),
    '',
    '/** What the model is asked for when a message may change the plan. */',
    'const SYSTEM =\n  ' + longString(p.system, '  '),
    '',
    '/** How a message is read in Auto mode: the answer is `{ "intent": "change" | "suggest" | "question" }`. */',
    'const READING =\n  ' + longString(p.reading, '  '),
    BODY.trimEnd(),
    '',
  ].join('\n')
  const values = ['adapterLogStore', 'addTreeItem', 'applyProposal', 'askChecked', 'askForChanges', 'canonicalJson', 'checkDependency', 'createChangeLog', 'createOperationBatch', 'flattenTree', 'freshIds', 'moveTreeItem', 'numberTree', 'readMarkdownList', 'removeTreeItem', 'routeChatMode', 'scheduleTree', 'treeFromDepths', 'undoLatestWhole', 'UNTRUSTED_CONTENT_PROMPT', 'wrapUntrusted', 'writeCsv', 'writeMarkdownList']
  const types = ['BatchDraft', 'ChangeProposal', 'ChatModeId', 'ChatOutcome', 'GraphLink', 'ILLMClient', 'MemoryAdapter', 'Subject', 'WorkingCalendar']
  return assemble(header, code, [...values.map((n) => value(RT, n)), ...types.map((n) => type(RT, n))])
}

const TEST = String.raw`
const OPS = [
  { op: 'add', id: 'whole', title: 'Whole' },
  { op: 'add', id: 'first', title: 'First', under: 'whole', duration: 2 },
  { op: 'add', id: 'second', title: 'Second', under: 'whole', duration: 1 },
  { op: 'depend', id: 'second', after: 'first' },
] as const

async function setup(reply: unknown = { operations: OPS }) {
  const llm = scriptedModel(() => ({ json: reply }))
  return { llm, plan: createWorkPlan({ memory: new InMemoryAdapter(), client: llm }) }
}

describe('work plan', () => {
  it('applies what the model proposes in change mode, schedules it, and undo restores', async () => {
    const { plan } = await setup()
    expect(await plan.ask('x', 'change')).toMatchObject({ status: 'applied' })
    const { numbers, schedule } = await plan.plan('2027-03-01', '2027-03-01')
    expect(numbers).toEqual({ whole: '1', first: '1.1', second: '1.2' })
    if (!schedule.ok) throw new Error(schedule.reason)
    expect(schedule.ready).toEqual(['first'])
    expect(schedule.tasks.second!.startDay).toBe(schedule.tasks.first!.finishDay + 1)
    expect(await plan.undo()).toMatchObject({ status: 'done' })
    expect(await plan.items()).toEqual([])
  })

  it('refuses a circle, and the whole batch with it', async () => {
    const { plan } = await setup()
    await plan.change(OPS)
    const before = await plan.items()
    expect(await plan.change([{ op: 'edit', id: 'first', title: 'Renamed' }, { op: 'depend', id: 'first', after: 'second' }])).toMatchObject({ status: 'rejected' })
    expect(await plan.items()).toEqual(before)
  })

  it('reads back the list it writes, and writes CSV', async () => {
    const { plan } = await setup()
    await plan.change(OPS)
    const copy = (await setup()).plan
    expect(await copy.importMarkdown(await plan.exportMarkdown())).toMatchObject({ status: 'applied' })
    expect(await copy.items()).toEqual(await plan.items())
    expect(await copy.exportCsv('2027-03-01', '2027-03-01')).toContain('1.2,Second,1,2027-03-03,2027-03-03')
  })

  it('asks no model when only an answer is wanted, and in auto mode leaves a question alone', async () => {
    const { llm, plan } = await setup({ intent: 'question' })
    expect(await plan.ask('x', 'answer')).toEqual({ status: 'answer' })
    expect(llm.calls).toHaveLength(0)
    expect(await plan.ask('x')).toEqual({ status: 'answer' })
    expect(llm.calls).toHaveLength(1)
  })
})
`

/** The files of a design's `work_plan`; none for a design without. */
export function workPlanFiles(d: AppDesign, header: string): SectionFile[] {
  if (!d.work_plan) return []
  // The generated test's dates assume Monday to Friday; another calendar gets the module only.
  const plain = !d.work_plan.working_days && !d.work_plan.holidays
  const test = assemble(header, TEST.trim() + '\n', [
    value('../src/work-plan.js', 'createWorkPlan'), value(RT, 'InMemoryAdapter'), value(KIT, 'scriptedModel'), value('vitest', 'describe'), value('vitest', 'expect'), value('vitest', 'it'),
  ])
  return [{ path: 'src/work-plan.ts', content: planFile(d.work_plan, header) }, ...(plain ? [{ path: 'test/work-plan.test.ts', content: test }] : [])]
}
