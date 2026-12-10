// The steps of an export: the code nodes (and the one model node) that the lowered flows of a design call. One reviewed template per
// step, configured by data from the design; nothing here is synthesised from design text. This file is copied as it stands into every
// export (host/steps-lib.ts) and is also what the exporter itself runs to describe the nodes, so the manifest the compilers read and
// the nodes that run cannot differ.
//
// The steps follow the app's own code (packages/app-generator output): the same rendering and wrapping of a document, the same
// batches, the same reading of an answer, the same record, the same plan and the same approval. Only the order differs: an app runs
// `judgeBatch` in one call; an export runs it as select, a model call per batch, record and report.
import { z } from 'zod'
import { defineNode } from '@buildaharness/nodes'
import {
  FileSystemAdapter,
  UNTRUSTED_CONTENT_PROMPT,
  adapterLogStore,
  adapterRecordStore,
  createApprovals,
  createFileMover,
  documentJudgeParts,
  excludingGate,
  fileStore,
  judgedRecords,
  listDocuments,
  readBatchEntries,
  unescapeFileName,
  writeReport,
  type Approvals,
  type DocumentFolder,
  type FileMover,
  type FsBackend,
  type RecordStore,
} from '@buildaharness/runtime'

// ---------------------------------------------------------------------------
// What the design says, as data
// ---------------------------------------------------------------------------

export interface EntryScalar {
  type: 'string' | 'boolean' | 'number' | 'integer'
  enum?: string[]
  /** The most characters a string may have: a longer one makes the whole entry unusable (it is dropped, not cut). */
  maxLength?: number
}

/** A list of flat objects, such as `items: [{what, owner, due?}]`. One level only. */
export interface EntryList {
  type: 'array'
  items: { properties: Record<string, EntryScalar>; required?: string[] }
  /** The most elements: more makes the whole entry unusable. */
  maxItems?: number
}

export type EntryProperty = EntryScalar | EntryList

export interface StepsPort {
  /** The environment variable that holds the folder. */
  rootEnv: string
  extensions: string[]
  maxFileBytes: number
  maxFiles?: number
  maxDepth?: number
  maxEntriesPerFolder?: number
  maxChars?: number
  maxHtmlChars?: number
  skipFolders?: string[]
  includeHidden?: boolean
  exclude?: string[]
}

export interface StepsJudgement {
  /** The folder port whose documents are judged. */
  port: string
  /** The instructions as the design has them; the text about outside-content tags is added here. */
  system: string
  records: string
  listKey: string
  idField: string
  entry: { properties: Record<string, EntryProperty>; required: string[] }
  batchSize?: number
  maxTokens: number
  /** What the model is asked at; 0 when left out. */
  temperature?: number
}

/** A report file written from the kept answers of a judgement (`parts.report_file`): one step per node of the design that uses the part. */
export interface StepsReport {
  /** The judgement whose records are listed. */
  judgement: string
  /** Where the folder comes from: the environment variable of the setting, else its default. */
  folder: { env: string; setting: string; default?: string }
  /** Where the file name comes from, the same way. */
  file: { env: string; setting: string; default?: string }
  title: string
  groupBy?: string
  itemsField?: string
}

export interface StepsMove {
  operation: 'move'
  port: string
  records: string
  judgement: string
  fromState: string
  where: { field: string; equals: string | number | boolean }
  /** Everything before `{id}`, with the trailing slash. */
  destination: string
  maxMoves: number
  retain: number
  protectedFolders?: string[]
  fingerprint: 'text' | 'bytes'
  irreversible: boolean
  /** The file name stem of the mover's log (`move`). */
  logPrefix: string
}

export interface StepsUndo {
  operation: 'undo'
  of: string
}

/** One scalar property of a custom action's input or output, as the design declares it. */
export interface StepsCustomProperty {
  type: 'string' | 'boolean' | 'number' | 'integer'
  enum?: string[]
}

/** A custom action: a hand-written function of an app module, run as one code step. `module` and `export` say where the host finds it. */
export interface StepsCustom {
  description: string
  module: string
  export: string
  /** What the function does to the world; `irreversible` (the default) holds every run for approval. */
  effect: 'none' | 'read' | 'reversible' | 'irreversible'
  input: { properties: Record<string, StepsCustomProperty>; required: string[] }
  output: { properties: Record<string, StepsCustomProperty>; required: string[] }
}

export interface StepsDesign {
  appId: string
  /** The environment variable that holds the folder the app keeps its records in; default `./.<appId>-data`. */
  dataEnv: string
  ports: Record<string, StepsPort>
  judgements: Record<string, StepsJudgement>
  decisions: Record<string, StepsMove | StepsUndo>
  /** Report files, by `<action>.<node>`. Left out when the design has none. */
  reports?: Record<string, StepsReport>
  /** Custom actions that name a function (`custom_actions.<name>.fn`), by action name. Left out when the design has none. */
  custom?: Record<string, StepsCustom>
  support: { langgraph: 'partial' | 'full' | 'missing'; crewai: 'partial' | 'full' | 'missing'; mastra: 'partial' | 'full' | 'missing'; microsoft_agent_framework: 'partial' | 'full' | 'missing' }
}

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

/** The registered node ids of an export, one per step. The lowering writes these into the flows. */
export const stepIds = {
  list: (app: string, port: string): string => `${app}.${port}.list`,
  select: (app: string, judgement: string): string => `${app}.${judgement}.select`,
  judge: (app: string, judgement: string): string => `${app}.${judgement}.judge`,
  record: (app: string, judgement: string): string => `${app}.${judgement}.record`,
  report: (app: string, judgement: string): string => `${app}.${judgement}.report`,
  plan: (app: string, decision: string): string => `${app}.${decision}.plan`,
  apply: (app: string, decision: string): string => `${app}.${decision}.apply`,
  /** `key` is `<action>.<node>` of the design's step that writes the report. */
  reportFile: (app: string, key: string): string => `${app}.report_file.${key}`,
  /** `name` is the custom action's name. */
  custom: (app: string, name: string): string => `${app}.custom.${name}`,
}

// ---------------------------------------------------------------------------
// The platform the steps stand on
// ---------------------------------------------------------------------------

/** Folders, records, movers and approvals of the app, as the steps need them. Built once per process by `createExportApp`. */
export interface ExportApp {
  folder(port: string): DocumentFolder
  records(name: string): RecordStore<Record<string, unknown>>
  mover(decision: string): FileMover
  approvals(): Approvals
  /** A setting's value: its environment variable, else the design's default. */
  setting(from: { env: string; default?: string }): string | undefined
}

declare module '@buildaharness/nodes' {
  interface NodePorts {
    app: ExportApp
  }
}

export interface ExportAppOptions {
  fs: FsBackend
  env: Record<string, string | undefined>
  /** What identifies a file's content for a move: bytes, not text (app-node: `nodeFileFingerprint`). */
  fingerprint?: (path: string) => Promise<string | undefined>
  /** Where the records go; default: the design's data variable, else `./.<appId>-data`. */
  dataDir?: string
}

export function createExportApp(design: StepsDesign, o: ExportAppOptions): ExportApp {
  const dataDir = (): string => o.dataDir ?? o.env[design.dataEnv] ?? `./.${design.appId}-data`
  const rootOf = (port: StepsPort): string => {
    const root = o.env[port.rootEnv]
    if (!root) throw new Error(`No folder is set: give the folder in ${port.rootEnv}`)
    return root.replace(/\/+$/, '') || '/'
  }
  const adapter = (): FileSystemAdapter => new FileSystemAdapter({ backend: o.fs, baseDir: dataDir(), namespace: 'data' })
  const movers = new Map<string, FileMover>()
  let approvals: Approvals | undefined
  const moverFor = (name: string): FileMover => {
    const d = design.decisions[name]
    const move = d?.operation === 'undo' ? design.decisions[d.of] : d
    const key = d?.operation === 'undo' ? d.of : name
    if (!move || move.operation !== 'move') throw new Error(`"${name}" is not a move`)
    let made = movers.get(key)
    if (!made) {
      made = createFileMover({
        fs: o.fs,
        root: rootOf(design.ports[move.port]!),
        store: adapterLogStore(adapter(), { prefix: `${move.logPrefix}:`, retain: move.retain }),
        maxMoves: move.maxMoves,
        ...(move.protectedFolders ? { protectedFolders: move.protectedFolders } : {}),
        ...(move.fingerprint === 'bytes' && o.fingerprint ? { fingerprint: o.fingerprint } : {}),
      })
      movers.set(key, made)
    }
    return made
  }
  return {
    folder(name) {
      const p = design.ports[name]
      if (!p) throw new Error(`There is no folder port "${name}"`)
      return {
        fs: o.fs,
        root: rootOf(p),
        ...(p.exclude?.length ? { mayRead: excludingGate(p.exclude) } : {}),
        extensions: p.extensions,
        maxFileBytes: p.maxFileBytes,
        ...(p.maxChars !== undefined ? { maxChars: p.maxChars } : {}),
        ...(p.maxHtmlChars !== undefined ? { maxHtmlChars: p.maxHtmlChars } : {}),
        ...(p.maxFiles !== undefined ? { maxFiles: p.maxFiles } : {}),
        ...(p.maxDepth !== undefined ? { maxDepth: p.maxDepth } : {}),
        ...(p.maxEntriesPerFolder !== undefined ? { maxEntriesPerFolder: p.maxEntriesPerFolder } : {}),
        ...(p.skipFolders ? { skipFolders: p.skipFolders } : {}),
        ...(p.includeHidden !== undefined ? { includeHidden: p.includeHidden } : {}),
      }
    },
    records: (name) => adapterRecordStore<Record<string, unknown>>(adapter(), `${name}:`),
    mover: moverFor,
    setting: (from) => o.env[from.env] || from.default,
    approvals() {
      if (!approvals) {
        const kinds: Record<string, FileMover['moveKind'] | FileMover['undoKind']> = {}
        for (const [name, d] of Object.entries(design.decisions)) kinds[name] = d.operation === 'move' ? moverFor(name).moveKind : moverFor(name).undoKind
        approvals = createApprovals({ store: fileStore(o.fs, `${dataDir()}/pending`), kinds })
      }
      return approvals
    },
  }
}

// ---------------------------------------------------------------------------
// The nodes
// ---------------------------------------------------------------------------

const DocRef = z.object({ id: z.string(), path: z.string(), name: z.string(), extension: z.string(), size: z.number() })
const Skipped = z.object({ path: z.string(), reason: z.string() })
const IdReason = z.object({ id: z.string(), reason: z.string() })
const Batch = z.object({ ids: z.array(z.string()), bases: z.array(z.string()), text: z.string() })
const Written = z.object({ id: z.string(), record: z.record(z.string(), z.unknown()) })
const Review = z.object({ status: z.enum(['ok', 'error']), outputs: z.record(z.string(), z.unknown()).optional(), error: z.string().optional() })

const scalarSchema = (p: EntryScalar): z.ZodTypeAny => {
  if (p.enum) return z.enum(p.enum as [string, ...string[]])
  if (p.type === 'integer') return z.number().int()
  if (p.type === 'number') return z.number()
  if (p.type === 'boolean') return z.boolean()
  return p.maxLength !== undefined ? z.string().max(p.maxLength) : z.string()
}

const objectShape = (properties: Record<string, EntryProperty>, required: readonly string[]): z.ZodObject<z.ZodRawShape> => {
  const shape: Record<string, z.ZodTypeAny> = {}
  for (const [key, p] of Object.entries(properties)) {
    let base: z.ZodTypeAny
    if (p.type === 'array') {
      const list = z.array(objectShape(p.items.properties, p.items.required ?? []))
      base = p.maxItems !== undefined ? list.max(p.maxItems) : list
    } else base = scalarSchema(p)
    shape[key] = required.includes(key) ? base : base.optional()
  }
  return z.object(shape)
}

/** One answer entry, as the design describes it (as the app's own check reads it: lists of flat objects, length and size limits). A bad entry loses only itself. */
export function entrySchema(entry: StepsJudgement['entry']): z.ZodType<Record<string, unknown>, z.ZodTypeDef, unknown> {
  return objectShape(entry.properties, entry.required) as unknown as z.ZodType<Record<string, unknown>, z.ZodTypeDef, unknown>
}

/** Free text is cut at 500 characters when kept, unless the design limited its length already (as the app keeps it). */
const cuttable = (p: EntryProperty): p is EntryScalar => p.type === 'string' && !p.enum && p.maxLength === undefined

/** One scalar or list as it is kept. `value` is absent only for an optional property. */
function keep(p: EntryProperty, value: unknown, required: boolean): { keep: boolean; value?: unknown } {
  if (p.type === 'array') {
    if (value === undefined) return { keep: false }
    const items = (value as Record<string, unknown>[]).map((x) => {
      const out: Record<string, unknown> = {}
      for (const [k, q] of Object.entries(p.items.properties)) {
        const r = keep(q, x[k], (p.items.required ?? []).includes(k))
        if (r.keep) out[k] = r.value
      }
      return out
    })
    return { keep: true, value: items }
  }
  if (required) return { keep: true, value: cuttable(p) ? (value as string).slice(0, 500) : value }
  if (cuttable(p)) return value ? { keep: true, value: (value as string).slice(0, 500) } : { keep: false }
  return value !== undefined ? { keep: true, value } : { keep: false }
}

/** What is kept for a document. The model's words are cut, so a long answer cannot fill the store (as the app's judgement does). */
function recordOf(j: StepsJudgement, entry: Record<string, unknown>, id: string): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, p] of Object.entries(j.entry.properties)) {
    if (key === j.idField) out[key] = id
    else {
      const r = keep(p, entry[key], j.entry.required.includes(key))
      if (r.keep) out[key] = r.value
    }
  }
  return out
}

const NONE = { level: 'none', network: [] as string[], storage: [] as string[] } as const
const common = (design: StepsDesign) => ({ version: 1, approval: 'none', events: [] as never[], support: { ...design.support } }) as const
const sizeOf = (n: number | undefined): number => Math.max(1, Math.floor(n ?? 20) || 1)
const isDone = (existing: { basis?: string } | undefined, basis: string | undefined): boolean => existing !== undefined && (basis === undefined || existing.basis === basis)

/** The text of the unreadable-answer failure. The report tells it from a failed call by this phrase, which is also the compilers' own. */
export const NO_USABLE_ENTRY = 'the answer held no usable entry'

/** Every step of the design, as registered nodes. */
/**
 * A step as the registry takes it: a function of input and environment that carries its declaration and `id@version`. Written out
 * here (it is structurally `NodeFunction` of `@buildaharness/nodes`) so the published declarations name no private package.
 */
export interface StepNode {
  (input: any, env?: any): Promise<any>
  readonly spec: any
  readonly ref: string
}

/** The function of a custom action as the host supplies it: `(input) => output`, sync or async. */
export type CustomFunction = (input: Record<string, unknown>) => unknown

const customScalar = (p: StepsCustomProperty): z.ZodTypeAny => {
  if (p.enum) return z.enum(p.enum as [string, ...string[]])
  // a whole number is a `number` here: the flow's state has no integer type, and a step whose input type differs from its wiring is refused
  return p.type === 'integer' || p.type === 'number' ? z.number() : p.type === 'boolean' ? z.boolean() : z.string()
}
const customObject = (o: StepsCustom['input']): z.ZodObject<Record<string, z.ZodTypeAny>> =>
  z.object(Object.fromEntries(Object.entries(o.properties).map(([k, p]) => [k, o.required.includes(k) ? customScalar(p) : customScalar(p).optional()])))

/**
 * Every step of the design as registered nodes. `functions` are the hand-written functions of the custom actions, by action name (the
 * host imports them from the copied modules); the exporter itself passes none, because describing a node does not run it.
 */
export function createSteps(design: StepsDesign, functions: Record<string, CustomFunction> = {}): StepNode[] {
  const app = design.appId
  const c = common(design)
  const nodes: StepNode[] = []

  for (const port of Object.keys(design.ports)) {
    nodes.push(
      defineNode({
        ...c,
        id: stepIds.list(app, port),
        description: `Lists the documents of the folder port "${port}": a walk with limits, and what was left out.`,
        kind: 'code',
        effects: { level: 'read', network: [], storage: ['files under the folder'] },
        budget: { modelCalls: 0, timeMs: 120_000 },
        input: z.object({}),
        output: z.object({ documents: z.array(DocRef), skipped: z.array(Skipped), truncated: z.string().optional() }),
        failure: 'closed',
        ports: ['app'],
        run: async (_input, { ports }) => {
          const listing = await listDocuments(ports.app.folder(port))
          return { documents: listing.documents, skipped: listing.skipped, ...(listing.truncated !== undefined ? { truncated: listing.truncated } : {}) }
        },
      }),
    )
  }

  for (const [name, j] of Object.entries(design.judgements)) {
    const entry = entrySchema(j.entry)
    const size = sizeOf(j.batchSize)

    nodes.push(
      defineNode({
        ...c,
        id: stepIds.select(app, name),
        description: `The documents not judged yet for "${name}", rendered and wrapped as outside text, in batches ready for a model.`,
        kind: 'code',
        effects: { level: 'read', network: [], storage: ['files under the folder', 'the judged records'] },
        budget: { modelCalls: 0, timeMs: 300_000 },
        input: z.object({ items: z.array(DocRef), again: z.boolean().optional() }),
        output: z.object({ batches: z.array(Batch), alreadyDone: z.array(z.string()), skipped: z.array(IdReason) }),
        failure: 'closed',
        ports: ['app'],
        run: async ({ items, again }, { ports }) => {
          const parts = documentJudgeParts(ports.app.folder(j.port))
          const store = ports.app.records(j.records)
          const out = { batches: [] as z.infer<typeof Batch>[], alreadyDone: [] as string[], skipped: [] as { id: string; reason: string }[] }
          const ready: { id: string; basis: string; text: string }[] = []
          for (const item of items) {
            const id = parts.id(item)
            const basis = await parts.basis(item)
            const existing = await store.get(id)
            if (!again && isDone(existing, basis)) {
              out.alreadyDone.push(id)
              continue
            }
            if (existing?.pinned) {
              out.skipped.push({ id, reason: 'pinned' })
              continue
            }
            const rendered = await parts.render(item)
            if ('skip' in rendered) out.skipped.push({ id, reason: rendered.skip })
            else ready.push({ id, basis, text: rendered.text })
          }
          for (let i = 0; i < ready.length; i += size) {
            const chunk = ready.slice(i, i + size)
            out.batches.push({ ids: chunk.map((r) => r.id), bases: chunk.map((r) => r.basis), text: chunk.map((r) => r.text).join('\n\n=====\n\n') })
          }
          return out
        },
      }),
    )

    nodes.push(
      defineNode({
        ...c,
        id: stepIds.judge(app, name),
        description: `Decides, for each document of a batch, the judgement "${name}".`,
        kind: 'model',
        effects: NONE,
        budget: { modelCalls: 1, timeMs: 300_000 },
        prompts: { system: { version: 1, text: `${j.system}\n\n${UNTRUSTED_CONTENT_PROMPT}`, slots: [] } },
        answer: { system: 'system', user: 'text', list: j.listKey, output: 'entries', maxTokens: j.maxTokens, ...(j.temperature !== undefined ? { temperature: j.temperature } : {}) },
        trust: { text: 'untrusted_external_content' },
        input: z.object({ text: z.string() }),
        output: z.object({ entries: z.array(entrySchemaForManifest(j.entry)) }),
        failure: 'closed',
        ports: ['model'],
        run: async ({ text }, { ports, prompt }) => {
          const answer = await ports.model.callChatSync(
            [
              { role: 'system', content: prompt('system') },
              { role: 'user', content: text },
            ],
            { temperature: j.temperature ?? 0, maxTokens: j.maxTokens },
          )
          const entries = readBatchEntries(answer, j.listKey, entry)
          if (!entries.length) throw new Error(NO_USABLE_ENTRY)
          return { entries }
        },
      }),
    )

    nodes.push(
      defineNode({
        ...c,
        id: stepIds.record(app, name),
        description: `Writes the judgements of one batch for "${name}". An id outside the batch, or a second entry for one, is ignored; a pinned record is never overwritten.`,
        kind: 'code',
        effects: { level: 'reversible', network: [], storage: ['the judged records'] },
        budget: { modelCalls: 0, timeMs: 60_000 },
        input: z.object({ ids: z.array(z.string()), bases: z.array(z.string()), entries: z.array(entrySchemaForManifest(j.entry)) }),
        output: z.object({ written: z.array(Written), unanswered: z.array(z.string()), skipped: z.array(IdReason) }),
        failure: 'closed',
        ports: ['app'],
        run: async ({ ids, bases, entries }, { ports }) => {
          const store = ports.app.records(j.records)
          const byId = new Map(ids.map((id, i) => [id, bases[i]] as const))
          const answered = new Set<string>()
          const written: z.infer<typeof Written>[] = []
          const skipped: { id: string; reason: string }[] = []
          for (const e of entries as Record<string, unknown>[]) {
            const named = String(e[j.idField])
            const id = byId.has(unescapeFileName(named)) ? unescapeFileName(named) : byId.has(named) ? named : undefined
            if (id === undefined || answered.has(id)) continue
            const made = recordOf(j, e, id)
            if ((await store.get(id))?.pinned) skipped.push({ id, reason: 'pinned' })
            else {
              await store.put(id, made, byId.get(id))
              written.push({ id, record: made })
            }
            answered.add(id)
          }
          return { written, unanswered: ids.filter((id) => !answered.has(id)), skipped }
        },
      }),
    )

    nodes.push(
      defineNode({
        ...c,
        id: stepIds.report(app, name),
        description: `The outcome of the judgement "${name}", in the shape the app returns: written, already done, skipped, unanswered, failed, not asked.`,
        kind: 'code',
        effects: NONE,
        budget: { modelCalls: 0, timeMs: 60_000 },
        input: z.object({ reviews: z.array(Review), batches: z.array(Batch), alreadyDone: z.array(z.string()), skipped: z.array(IdReason) }),
        output: z.object({
          status: z.string(),
          written: z.array(Written),
          settled: z.array(z.string()),
          alreadyDone: z.array(z.string()),
          skipped: z.array(IdReason),
          unanswered: z.array(z.string()),
          failed: z.array(z.string()),
          notAsked: z.array(z.string()),
          failedCalls: z.number(),
          firstError: z.object({ kind: z.string(), message: z.string() }).optional(),
        }),
        failure: 'closed',
        ports: [],
        run: async ({ reviews, batches, alreadyDone, skipped }) => {
          const written: z.infer<typeof Written>[] = []
          const unanswered: string[] = []
          const failed: string[] = []
          const skippedAll = [...skipped]
          let failedCalls = 0
          let firstError: { kind: string; message: string } | undefined
          reviews.forEach((review, i) => {
            const ids = batches[i]?.ids ?? []
            if (review.status === 'ok') {
              const rec = (review.outputs?.['record'] ?? {}) as { written?: z.infer<typeof Written>[]; unanswered?: string[]; skipped?: { id: string; reason: string }[] }
              written.push(...(rec.written ?? []))
              unanswered.push(...(rec.unanswered ?? []))
              skippedAll.push(...(rec.skipped ?? []))
              return
            }
            failedCalls++
            const message = review.error ?? 'the step failed'
            if (message.includes(NO_USABLE_ENTRY)) {
              unanswered.push(...ids)
              firstError ??= { kind: 'unreadable', message: 'The answer held no entry that could be read' }
            } else {
              failed.push(...ids)
              firstError ??= { kind: 'call_failed', message }
            }
          })
          return { status: 'complete', written, settled: [], alreadyDone, skipped: skippedAll, unanswered, failed, notAsked: [], failedCalls, ...(firstError ? { firstError } : {}) }
        },
      }),
    )
  }

  for (const [key, r] of Object.entries(design.reports ?? {})) {
    const j = design.judgements[r.judgement]
    if (!j) throw new Error(`The report "${key}" names the judgement "${r.judgement}", which the design does not have`)
    nodes.push(
      defineNode({
        ...c,
        id: stepIds.reportFile(app, key),
        description: `Writes one report file from the kept answers of "${r.judgement}": grouped${r.groupBy ? ` by ${r.groupBy}` : ''}, with a count of the items that have no current answer. Written by the app, never by a model.`,
        kind: 'code',
        effects: { level: 'reversible', network: [], storage: ['the judged records', 'one report file in the folder: a report the app wrote earlier is replaced; any other file is refused'] },
        budget: { modelCalls: 0, timeMs: 60_000 },
        input: z.object({ items: z.array(DocRef) }),
        output: z.object({ written: z.string(), answered: z.number(), listed: z.number(), unanswered: z.number(), groups: z.number(), atomic: z.boolean(), truncated: z.boolean() }),
        failure: 'closed',
        ports: ['app'],
        run: async ({ items }, { ports }) => {
          const folder = ports.app.setting(r.folder)
          if (!folder) throw new Error(`No folder is set (${r.folder.setting}): give the folder in ${r.folder.env}`)
          const fileName = ports.app.setting(r.file)
          if (!fileName) throw new Error(`No report file name is set (${r.file.setting}): give it in ${r.file.env}`)
          const port = ports.app.folder(j.port)
          const result = await writeReport(items, documentJudgeParts(port), ports.app.records(j.records), {
            fs: port.fs,
            folder,
            fileName,
            title: r.title,
            ...(r.groupBy !== undefined ? { groupBy: r.groupBy } : {}),
            ...(r.itemsField !== undefined ? { itemsField: r.itemsField } : {}),
          })
          return result
        },
      }),
    )
  }

  for (const [name, a] of Object.entries(design.custom ?? {})) {
    nodes.push(
      defineNode({
        ...c,
        id: stepIds.custom(app, name),
        description: `${a.description} A hand-written function (${a.export} of ${a.module}); its effects are the ones the design declares (${a.effect}).`,
        kind: 'code',
        effects: { level: a.effect, network: [], storage: a.effect === 'none' ? [] : ['whatever the hand-written function touches'] },
        approval: a.effect === 'irreversible' ? 'required' : 'none',
        budget: { modelCalls: 0, timeMs: 300_000 },
        input: customObject(a.input),
        output: customObject(a.output),
        failure: 'closed',
        ports: [],
        run: async (input: Record<string, unknown>) => {
          const fn = functions[name]
          if (!fn) throw new Error(`The function ${a.export} of ${a.module} is not available here: the host supplies it`)
          return (await fn(input)) as Record<string, unknown>
        },
      }),
    )
  }

  for (const [name, d] of Object.entries(design.decisions)) {
    if (d.operation === 'move') {
      nodes.push(
        defineNode({
          ...c,
          id: stepIds.plan(app, name),
          description: `Plans the decision "${name}" from the documents listed and their judgements, and puts it up for a person. Nothing moves.`,
          kind: 'code',
          effects: { level: 'reversible', network: [], storage: ['the pending decision'] },
          budget: { modelCalls: 0, timeMs: 120_000 },
          input: z.object({ documents: z.array(DocRef) }),
          output: PlanOutput,
          failure: 'closed',
          ports: ['app'],
          run: async ({ documents }, { ports }) => {
            const folder = ports.app.folder(d.port)
            // Only an answer about the file as it is now counts: a changed file is judged again first.
            const current = await judgedRecords(documents.filter((x) => !x.id.startsWith(d.destination)), documentJudgeParts(folder), ports.app.records(d.records))
            const wanted = current.filter((x) => (x.record as Record<string, unknown>)[d.where.field] === d.where.equals).map((x) => ({ from: x.id, to: d.destination + x.id }))
            const plan = await ports.app.mover(name).planMoves(wanted)
            const notPlanned = plan.refused.map((r) => ({ id: r.from, reason: r.reason }))
            if (plan.moves.length === 0) {
              return { staged: false, count: 0, waiting: 0, notPlanned, reason: `No judged document has ${d.where.field} ${JSON.stringify(d.where.equals)}, or none is left to move.` }
            }
            const pending = await ports.app.approvals().stage(name, { moves: plan.moves })
            return { staged: true, count: plan.moves.length, waiting: plan.later.length, notPlanned, pendingId: pending.id, fingerprint: pending.fingerprint, summary: pending.shown.summary }
          },
        }),
      )
    } else {
      nodes.push(
        defineNode({
          ...c,
          id: stepIds.plan(app, name),
          description: `Plans the decision "${name}": puts the last ${d.of} back, once a person approves. Nothing moves.`,
          kind: 'code',
          effects: { level: 'reversible', network: [], storage: ['the pending decision'] },
          budget: { modelCalls: 0, timeMs: 60_000 },
          input: z.object({}),
          output: PlanOutput,
          failure: 'closed',
          ports: ['app'],
          run: async (_input, { ports }) => {
            const last = await ports.app.mover(name).log.latestUndoable()
            if (!last) return { staged: false, count: 0, waiting: 0, notPlanned: [], reason: `There is no ${d.of} to undo.` }
            const pending = await ports.app.approvals().stage(name, { actionId: last.actionId })
            return { staged: true, count: 1, waiting: 0, notPlanned: [], pendingId: pending.id, fingerprint: pending.fingerprint, summary: pending.shown.summary }
          },
        }),
      )
    }
    const irreversible = d.operation === 'move' && d.irreversible
    nodes.push(
      defineNode({
        ...c,
        approval: 'required',
        id: stepIds.apply(app, name),
        description: `Applies the decision "${name}" exactly as it was shown: refused when anything changed since. No model runs here. The operator confirms in the node service as well.`,
        kind: 'code',
        effects: { level: irreversible ? 'irreversible' : 'reversible', network: [], storage: ['files under the folder', 'the change log'] },
        budget: { modelCalls: 0, timeMs: 300_000 },
        input: z.object({ pendingId: z.string(), fingerprint: z.string() }),
        output: z.object({ status: z.string(), reason: z.string().optional(), error: z.string().optional(), result: z.record(z.string(), z.unknown()).optional() }),
        failure: 'closed',
        ports: ['app'],
        run: async ({ pendingId, fingerprint }, { ports }) => {
          const answer = await ports.app.approvals().approve(pendingId, fingerprint)
          if (answer.status === 'applied') return { status: 'applied', result: (answer.result ?? {}) as Record<string, unknown> }
          if (answer.status === 'refused') return { status: 'refused', reason: answer.reason, ...(answer.error ? { error: answer.error } : {}) }
          return { status: answer.status, error: answer.error }
        },
      }),
    )
  }
  return nodes
}

const PlanOutput = z.object({
  staged: z.boolean(),
  count: z.number(),
  waiting: z.number(),
  notPlanned: z.array(IdReason),
  reason: z.string().optional(),
  pendingId: z.string().optional(),
  fingerprint: z.string().optional(),
  summary: z.string().optional(),
})

/** The item schema as the manifest holds it: the same object, with the design's own optional marks. */
function entrySchemaForManifest(entry: StepsJudgement['entry']): z.ZodObject<z.ZodRawShape> {
  return entrySchema(entry) as unknown as z.ZodObject<z.ZodRawShape>
}
