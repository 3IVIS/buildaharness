// The design reader: runs a design by reading it, with no generated code (plans/app_web_export_plan.md). Every step a design can
// name is one fixed function here, calling the same shared parts the generated app calls, so the two behave the same
// (test/reader.test.ts runs the same cases through both). It has no key, no provider and no address: the model is a client the
// host gives it, already behind the host's spending cap.
import type { AppDesign, PartCatalogue } from '@buildaharness/flow-spec/design'
import {
  AppActionError, FileSystemAdapter, UNTRUSTED_CONTENT_PROMPT, adapterLogStore, adapterRecordStore, createApprovals, createAppSession,
  createFileMover, createJobRunner, documentJudgeParts, excludingGate, fileStore, judgeBatch, judgedRecords, listDocuments, textModelOf, withCallType, writeReport,
  type ActionSpec, type AppActionContext, type AppSession, type DocumentFolder, type DocumentRef, type FsBackend, type ILLMClient,
} from '@buildaharness/runtime'
import { z } from 'zod'
import { CONDITION, checkForReader } from './reader-check.js'

export { READER_BACKENDS, READER_LIMITS, ReaderError, checkForReader } from './reader-check.js'

type Obj = Record<string, any>

export interface ReaderPlatform {
  /** The files the person added. Needs `stat` and `rename`. */
  fs: FsBackend
  /** Where each folder port of the design reads, by port name. Chosen by the host, never by the design. */
  folders: Record<string, string>
  /** Where the app keeps its records, apart from the folders. */
  dataDir: string
  /** The model, behind the host's cap. Absent: actions that ask a model fail before anything is read. */
  client?: () => Promise<ILLMClient>
}

/** What a state value came from, so a host or a case driver can say what became of each file. */
export type ValueRole = 'documents' | 'listSkipped' | `judge.${string}` | 'other'

export interface ReaderApp {
  design: AppDesign
  session: AppSession
  /** The roles of an action's returned keys. */
  roles(action: string): Record<string, { role: ValueRole; judgement?: string }>
  /** Every kept record, by record name and item id. */
  records(): Promise<Record<string, unknown>>
  /** The moves a waiting decision would make, as full paths; none for an unknown decision. */
  proposed(decisionId: string): Promise<{ from: string; to: string }[]>
}

const scalarOf = (p: Obj): z.ZodType => {
  if (p.enum) return z.enum(p.enum as [string, ...string[]])
  if (p.type === 'integer') return z.number().int()
  if (p.type === 'boolean') return z.boolean()
  if (p.type === 'number') return z.number()
  return p.maxLength !== undefined ? z.string().max(p.maxLength as number) : z.string()
}
const objectOf = (p: Obj): z.ZodType => {
  const required = new Set((p.required ?? []) as string[])
  return z.object(Object.fromEntries(Object.entries(p.properties as Record<string, Obj>).map(([k, q]) => [k, required.has(k) ? valueOf(q) : valueOf(q).optional()])))
}
const valueOf = (p: Obj): z.ZodType => {
  if (p.type === 'object') return objectOf(p)
  if (p.type === 'array') {
    const list = z.array(objectOf(p.items as Obj))
    return p.maxItems !== undefined ? list.max(p.maxItems as number) : list
  }
  return scalarOf(p)
}

const cuttable = (p: Obj): boolean => p.type === 'string' && !p.enum && p.maxLength === undefined
/** What is kept of an answer: free strings cut at 500, an empty optional one left out (as the generated record does). */
function keep(value: any, p: Obj): unknown {
  if (p.type === 'array') return (value as Obj[]).map((x) => keepFields(x, p.items as Obj))
  if (p.type === 'object') return keepFields(value as Obj, p)
  return cuttable(p) ? (value as string).slice(0, 500) : value
}
function keepFields(value: Obj, p: Obj): Obj {
  const required = new Set((p.required ?? []) as string[])
  const out: Obj = {}
  for (const [k, q] of Object.entries(p.properties as Record<string, Obj>)) {
    const v = value[k]
    if (!required.has(k) && (cuttable(q) ? !v : v === undefined)) continue
    out[k] = keep(v, q)
  }
  return out
}

const literalOf = (text: string): unknown => (/^['"]/.test(text) ? text.slice(1, -1) : text === 'true' ? true : text === 'false' ? false : Number(text))
const stateKey = (ref: unknown): string => String(ref).slice('$.state.'.length)

interface State {
  values: Map<string, unknown>
  roles: Map<string, { role: ValueRole; judgement?: string }>
}

/** Builds the app of a design. The design is checked first, and refused as a whole if anything in it is not on the allow-list. */
export function readDesign(input: unknown, catalogue: PartCatalogue, platform: ReaderPlatform): ReaderApp {
  const d = checkForReader(input, catalogue)
  const { fs, dataDir } = platform
  const ports = new Map(Object.entries((d.ports ?? {}) as Record<string, Obj>))
  const judgements = new Map(Object.entries((d.judgements ?? {}) as Record<string, Obj>))
  const decisions = new Map(Object.entries((d.decisions ?? {}) as Record<string, Obj>))

  const rootOf = (port: string): string => {
    const root = platform.folders[port]?.replace(/\/+$/, '')
    if (!root) throw new AppActionError(`No folder is set for ${port}`)
    return root
  }
  const folderOf = (name: string): DocumentFolder => {
    const p = ports.get(name)!
    const limits = Object.fromEntries(['extensions', 'maxFileBytes', 'maxChars', 'maxFiles', 'maxDepth', 'skipFolders'].filter((k) => p[k] !== undefined).map((k) => [k, p[k]]))
    const excluded = p.exclude as string[] | undefined
    // the files the design says no model may read stay unread here too
    return { fs, root: rootOf(name), ...(excluded?.length ? { mayRead: excludingGate(excluded) } : {}), ...limits } as DocumentFolder
  }
  const adapter = new FileSystemAdapter({ backend: fs, baseDir: dataDir, namespace: 'data' })
  const stores = new Map([...judgements.values()].map((j) => [j.records as string, adapterRecordStore<Obj>(adapter, `${j.records}:`)]))

  const movers = new Map(
    [...decisions].filter(([, dec]) => dec.operation === 'move').map(([name, dec]) => [
      name,
      createFileMover({ fs, root: rootOf(dec.port as string), store: adapterLogStore(adapter, { prefix: `${name}:`, retain: (dec.retain as number | undefined) ?? 20 }), maxMoves: dec.maxMoves as number }),
    ]),
  )
  const kinds = new Map<string, ReturnType<typeof createFileMover>['moveKind']>()
  for (const [name, dec] of decisions) {
    if (dec.operation === 'move') kinds.set(name, movers.get(name)!.moveKind)
    else kinds.set(name, movers.get(dec.of as string)!.undoKind as never)
  }
  const approvals = decisions.size ? createApprovals({ store: fileStore(fs, `${dataDir}/pending`), kinds: Object.fromEntries(kinds) as never }) : undefined

  const client = async (): Promise<ILLMClient> => {
    if (!platform.client) throw new AppActionError('No model is connected.')
    return platform.client()
  }

  const specOf = (j: Obj) => {
    const props = j.entry.properties as Record<string, Obj>
    const required = new Set((j.entry.required ?? []) as string[])
    const folder = folderOf(j.source.port as string)
    return {
      ...documentJudgeParts(folder),
      // the notice about untrusted text is always added: a design cannot take it away
      system: `${j.system}\n\n${UNTRUSTED_CONTENT_PROMPT}`,
      listKey: j.list_key as string,
      entry: objectOf(j.entry as Obj) as z.ZodType<Obj>,
      entryId: (entry: Obj) => entry[j.id_field as string] as string,
      toRecord: (entry: Obj, item: DocumentRef): Obj => {
        const out: Obj = {}
        for (const [k, p] of Object.entries(props)) {
          if (k === j.id_field) out[k] = item.id
          else if (!required.has(k) && (p.type === 'string' && cuttable(p) ? !entry[k] : entry[k] === undefined)) continue
          else out[k] = keep(entry[k], p)
        }
        return out
      },
    }
  }

  // -- the three steps. There is no other way for a design to run anything. ---------------------------------------------------
  async function runStep(node: Obj, state: State, ctx: AppActionContext, ready: () => Promise<ILLMClient>): Promise<void> {
    const config = node.config as Obj
    const take = (field: string, value: unknown, role: ValueRole, judgement?: string): void => {
      const key = (node.output_map as Record<string, string> | undefined)?.[field]
      if (key === undefined) return
      state.values.set(key, value)
      state.roles.set(key, { role, ...(judgement ? { judgement } : {}) })
    }
    if (node.node_id === 'parts.documents') {
      const listing = await listDocuments(folderOf(config.port as string))
      take('documents', listing.documents, 'documents')
      take('skipped', listing.skipped, 'listSkipped')
      take('truncated', listing.truncated, 'other')
      return
    }
    const name = config.judgement as string
    const j = judgements.get(name)!
    const inputs = (node.input_map ?? {}) as Record<string, string>
    const items = (state.values.get(stateKey(inputs.items)) ?? []) as DocumentRef[]
    const store = stores.get(j.records as string)!
    if (node.node_id === 'parts.judge_batch') {
      const llm = await ready()
      const ask = textModelOf(withCallType(llm, name.replaceAll('_', '-')), {
        ...(j.temperature !== undefined ? { temperature: j.temperature as number } : {}),
        ...(j.max_tokens !== undefined ? { maxTokens: j.max_tokens as number } : {}),
      })
      const again = inputs.again ? state.values.get(stateKey(inputs.again)) : undefined
      const judged = await judgeBatch(items, specOf(j), {
        ask,
        store,
        ...(j.batch_size !== undefined ? { batchSize: j.batch_size as number } : {}),
        ...(again ? { again: true } : {}),
        shouldStop: ctx.shouldStop,
        signal: ctx.signal,
        progress: { label: `Judging ${name.replaceAll('_', ' ')}`, emit: ctx.progress },
      })
      const out: Record<string, unknown> = { ...judged, written: judged.written.map((w) => w.record) }
      for (const field of ['status', 'written', 'settled', 'alreadyDone', 'skipped', 'unanswered', 'failed', 'notAsked', 'failedCalls', 'firstError']) take(field, out[field], `judge.${field}`, name)
      return
    }
    // parts.report_file writeReport: into a folder the app reads, under the design's plain file name
    const port = [...ports].find(([, p]) => p.root_setting === config.folder_setting)![0]
    const report = await writeReport(items, documentJudgeParts(folderOf(j.source.port as string)), store, {
      fs,
      folder: rootOf(port),
      fileName: (d.settings as Record<string, Obj>)[config.file_setting as string]!.default as string,
      title: config.title as string,
      ...(config.group_by !== undefined ? { groupBy: config.group_by as string } : {}),
      ...(config.items_field !== undefined ? { itemsField: config.items_field as string } : {}),
    })
    for (const [field, value] of Object.entries(report)) take(field, value, 'other')
  }

  async function runFlow(action: Obj, state: State, ctx: AppActionContext, ready: () => Promise<ILLMClient>): Promise<void> {
    const nodes = new Map((action.flow.nodes as Obj[]).map((n) => [n.id as string, n]))
    const next = new Map((action.flow.edges as Obj[]).map((e) => [e.from as string, e.to as string]))
    let node = (action.flow.nodes as Obj[]).find((n) => n.type === 'input')
    // the check refused circles, so each node runs at most once
    for (let step = 0; node && node.type !== 'output' && step <= nodes.size; step++) {
      let to = next.get(node.id as string)
      if (node.type === 'registered_node') await runStep(node, state, ctx, ready)
      else if (node.type === 'transform') {
        for (const pair of (node.mapping ?? []) as Obj[]) {
          const from = stateKey(pair.from)
          state.values.set(stateKey(pair.to), state.values.get(from))
          state.roles.set(stateKey(pair.to), state.roles.get(from) ?? { role: 'other' })
        }
      } else if (node.type === 'condition') {
        const [, key, operator, literal] = CONDITION.exec(node.branches[0].condition.expr as string)!
        const equal = state.values.get(key!) === literalOf(literal!)
        to = (equal === (operator === '==') ? node.branches[0].target : node.default_target) as string
      }
      node = to === undefined ? undefined : nodes.get(to)
    }
  }

  const rolesOf = new Map<string, Record<string, { role: ValueRole; judgement?: string }>>()

  function actionOf(name: string, action: Obj): ActionSpec<Obj, Obj> {
    const inputNode = (action.flow.nodes as Obj[]).find((n) => n.type === 'input')!
    const props = (inputNode.output_schema?.properties ?? {}) as Record<string, Obj>
    const required = new Set((inputNode.output_schema?.required ?? []) as string[])
    const input = z.object(Object.fromEntries(Object.entries(props).map(([k, p]) => [k, required.has(k) ? scalarOf(p) : scalarOf(p).optional()]))).strict()
    return {
      input: input as z.ZodType<Obj>,
      stop: action.stop,
      takesMessages: false,
      async run(args, ctx) {
        const state: State = { values: new Map(Object.entries(args)), roles: new Map() }
        // the model is made before anything is read, so a missing key fails early
        let made: Promise<ILLMClient> | undefined
        const ready = (): Promise<ILLMClient> => (made ??= client())
        await runFlow(action, state, ctx, ready)

        const result: Obj = {}
        const roles: Record<string, { role: ValueRole; judgement?: string }> = {}
        for (const key of (action.returns ?? []) as string[]) {
          const value = state.values.get(key)
          roles[key] = state.roles.get(key) ?? { role: 'other' }
          if (value === undefined) continue
          result[key] = roles[key]!.role === 'documents' ? (value as DocumentRef[]).map((x: any) => ({ id: x.id, size: x.size })) : value
        }
        rolesOf.set(name, roles)

        const dec = action.decision ? decisions.get(action.decision as string) : undefined
        if (!dec) return result
        if (dec.operation === 'undo') {
          const mover = movers.get(dec.of as string)!
          const last = await mover.log.latestUndoable()
          if (!last) return { staged: false, reason: `There is no ${dec.of} to undo.`, ...result }
          await ctx.stage(action.decision as never, { actionId: last.actionId } as never)
          return { staged: true, ...result }
        }
        const judgement = [...judgements.values()].find((j) => j.records === dec.plan.records)!
        const destination = (dec.plan.to as string).slice(0, -'{id}'.length)
        const documents = (state.values.get(dec.plan.from_state as string) ?? []) as DocumentRef[]
        // only an answer about the file as it is now counts: a changed file is judged again first
        const current = await judgedRecords(documents.filter((x) => !x.id.startsWith(destination)), documentJudgeParts(folderOf(judgement.source.port as string)), stores.get(judgement.records as string)!)
        const wanted = current.filter((x) => x.record[dec.plan.where.field as string] === dec.plan.where.equals).map((x) => ({ from: x.id, to: destination + x.id }))
        const plan = await movers.get(action.decision as string)!.planMoves(wanted)
        const notPlanned = plan.refused.map((r) => ({ id: r.from, reason: r.reason }))
        if (!plan.moves.length) return { staged: false, count: 0, waiting: 0, notPlanned, reason: `No judged document has ${dec.plan.where.field} ${JSON.stringify(dec.plan.where.equals)}, or none is left to move.`, ...result }
        await ctx.stage(action.decision as never, { moves: plan.moves } as never)
        return { staged: true, count: plan.moves.length, waiting: plan.later.length, notPlanned, ...result }
      },
    }
  }

  const session = createAppSession({
    name: d.identity.id,
    ...(approvals ? { approvals } : {}),
    jobs: createJobRunner(),
    actions: Object.fromEntries(Object.entries(d.actions).map(([name, a]) => [name, actionOf(name, a as Obj)])),
  })

  return {
    design: d,
    session,
    roles: (action) => rolesOf.get(action) ?? {},
    async proposed(decisionId) {
      const pending = await approvals?.get(decisionId)
      if (!pending) return []
      const dec = decisions.get(pending.kind)!
      if (dec.operation === 'move') return ((pending.basis as { moves?: { from: string; to: string }[] } | null)?.moves ?? []).map(({ from, to }) => ({ from, to }))
      const undo = await movers.get(dec.of as string)!.log.previewUndo((pending.payload as { actionId: string }).actionId)
      // putting a move back: from where each file is now to where it was
      return undo.restorable.flatMap((e) => {
        const { from, to } = e.locator as { from: string; to: string }
        return e.after?.at === 'to' ? [{ from: to, to: from }] : [{ from, to }]
      })
    },
    async records() {
      const out: Record<string, unknown> = {}
      for (const record of stores.keys()) {
        for (const file of await fs.readDir(`${dataDir}/data`)) {
          const entry = JSON.parse((await fs.readTextFile(`${dataDir}/data/${file}`)) ?? 'null') as { key?: string; value?: { record?: unknown } } | null
          if (entry?.key?.startsWith(`${record}:`)) out[entry.key.slice(record.length + 1)] = entry.value?.record
        }
      }
      return out
    },
  }
}
