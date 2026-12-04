// What a design's `texts` become: src/texts.ts (a store of texts that carry suggestions, comments and saved versions, on the shared
// versioned_format, text_anchor, anchored_proposals, versions and keyed_queue parts) and test/texts.test.ts. The stored form (the keys, the
// format version, the order of the keys of every stored object) comes from the design; the rules (what an accept does, what a restore keeps,
// which snapshots are dropped) are the shared parts'. Nothing is written for a design that has no `texts`.
import type { AppDesign } from '@buildaharness/flow-spec/design'
import { RT, assemble, lit, type SectionFile, type, value } from './section-support.js'

/** What the design says, as the generated code reads it. camelCase, and every optional rule spelt out. */
function config(d: AppDesign): string {
  const t = d.texts!
  const out = {
    noun: t.noun,
    ...(t.unreadable !== undefined ? { unreadable: t.unreadable } : {}),
    idPrefix: t.id_prefix,
    storedAt: t.stored_at,
    format: { name: t.format.name, version: t.format.version, field: t.format.field, strings: t.format.strings, lists: t.format.lists, defaults: t.format.defaults ?? {}, initial: t.format.initial },
    files: t.files,
    keys: t.keys,
    sectionsFromHeadings: t.sections !== undefined,
    idMigrations: (t.id_migrations ?? []).map((m) => ({ list: m.list, prefix: m.prefix, id: m.id, follow: m.follow ?? [] })),
    passages: t.passages ? { list: t.passages.list, field: t.passages.field, file: t.passages.file, ...(t.passages.needs_file_when !== undefined ? { needsFileWhen: t.passages.needs_file_when } : {}) } : null,
    follow: t.follow ? { ...(t.follow.claims ? { claims: { list: t.follow.claims.list, quoteField: t.follow.claims.quote_field, positionField: t.follow.claims.position_field, ...(t.follow.claims.kept_field !== undefined ? { keptField: t.follow.claims.kept_field } : {}) } } : {}), ...(t.follow.links ? { links: { list: t.follow.links.list, originField: t.follow.links.origin_field, proposed: t.follow.links.proposed, sectionType: t.follow.links.section_type } } : {}) } : null,
    commentIdTemplate: t.comments.id,
    commentOrigin: t.comments.origin,
    suggestionIdPrefix: t.suggestions.id_prefix,
    suggestionNoun: t.suggestions.noun,
    marksUsed: t.suggestions.marks_used ? { list: t.suggestions.marks_used.list, idsField: t.suggestions.marks_used.ids_field, stateField: t.suggestions.marks_used.state_field, state: t.suggestions.marks_used.state, ...(t.suggestions.marks_used.section_field !== undefined ? { sectionField: t.suggestions.marks_used.section_field } : {}) } : null,
    snapshots: {
      kinds: t.snapshots.kinds,
      retention: t.snapshots.retention.map((r) => ({ kind: r.kind, ...(r.label !== undefined ? { label: r.label } : {}), ...(r.not_label !== undefined ? { notLabel: r.not_label } : {}), max: r.max })),
      labels: { saved: t.snapshots.labels.saved, beforeLargeChange: t.snapshots.labels.before_large_change, beforeAccept: t.snapshots.labels.before_accept, beforeRestore: t.snapshots.labels.before_restore },
      readiness: t.snapshots.readiness,
      historyChange: t.snapshots.history_change === true,
      restoreFeature: t.snapshots.restore_feature,
      publishedStatus: t.snapshots.published_status,
      keepOnRestore: t.snapshots.keep_on_restore,
    },
    readOnly: t.queue.read_only,
    featureKeys: Object.fromEntries(Object.entries(t.feature_keys).map(([key, g]) => [key, { features: g.features, omitZeroBudgets: g.omit_zero_budgets ?? false }])),
    ...(t.schema ? { schema: { root: t.schema.meta, records: t.schema.records } } : {}),
  }
  return `export const TEXTS: TextsConfig = ${JSON.stringify(out, null, 2)}`
}

const TYPES = String.raw`/** The design's description of the store, as the code below reads it. */
export interface TextsConfig {
  noun: string
  idPrefix: string
  storedAt: { record: string; index: string; setting: string }
  format: { name: string; version: number; field: string; strings: string[]; lists: string[]; defaults: Record<string, unknown>; initial: Record<string, unknown> }
  files: { text: string; meta: string; versions: string }
  keys: Record<string, string[]>
  sectionsFromHeadings: boolean
  idMigrations: { list: string; prefix: string; id: string; follow: { list: string; field: string }[] }[]
  passages: { list: string; field: string; file: string; needsFileWhen?: string } | null
  follow: { claims?: { list: string; quoteField: string; positionField: string; keptField?: string }; links?: { list: string; originField: string; proposed: string; sectionType: string } } | null
  commentIdTemplate: string
  commentOrigin: string
  suggestionIdPrefix: string
  suggestionNoun: string
  marksUsed: { list: string; idsField: string; stateField: string; state: string; sectionField?: string } | null
  snapshots: {
    kinds: string[]
    retention: { kind: string; label?: string; notLabel?: string; max: number }[]
    labels: { saved: string; beforeLargeChange: string; beforeAccept: string; beforeRestore: string }
    readiness: { key: string; count: 0 | { in: string; where: string; equals: string } | { claims: 'unsourced' | 'doubtful' } }[]
    historyChange: boolean
    restoreFeature: string
    publishedStatus: string
    keepOnRestore: string[]
  }
  readOnly: string[]
  featureKeys: Record<string, { features: string[]; omitZeroBudgets: boolean }>
}

export interface TextSpan {
  start: number
  end: number
  quote: string
}

export interface TextSection {
  id: string
  heading: string
  level: number
  order: number
  parentId?: string
  purpose?: string
  span: { start: number; end: number }
  review: { state: string; reason?: string; setBy?: string; at?: string }
}

export interface TextComment {
  id: string
  articleId: string
  text: string
  state: string
  conflictsWith: string[]
  origin: string
  span?: TextSpan
  outdated?: boolean
  suggestionId?: string
  capturedAt: string
  [key: string]: unknown
}

export interface TextSuggestion {
  id: string
  span: TextSpan
  replacement: string
  reason: string
  proposedBy: string
  model?: string
  commentIds?: string[]
  sectionIds?: string[]
  state: ProposalState
  createdAt: string
  [key: string]: unknown
}

/** What a text keeps besides its words. The fields the design's keys do not name (claims, sources, links, ideas ...) are carried as they were read. */
export interface TextMeta {
  id: string
  title: string
  name?: string
  status: string
  sections: TextSection[]
  comments: TextComment[]
  suggestions: TextSuggestion[]
  [key: string]: unknown
}

export interface TextSnapshot {
  readonly kind: string
  readonly label?: string
  readonly at: string
  readonly markdown: string
  readonly meta: TextMeta
  readonly readiness: Record<string, number>
}

export interface TextBundle {
  markdown: string
  meta: TextMeta
  snapshots: TextSnapshot[]
}

/** One text as the files it is kept in: the words, the metadata and one file for each saved version. */
export type TextFolder = Record<string, string>

export type TextLoad = { ok: true; bundle: TextBundle } | { ok: false; reason: string }
export type Refusal = { ok: false; reason: string }`

const CORE = String.raw`const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const fill = (template: string, values: Record<string, string | number>): string => template.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k]))
const PUBLISHED = TEXTS.snapshots.kinds[TEXTS.snapshots.kinds.length - 1] as string
const SAVED = TEXTS.snapshots.kinds[0] as string

/** The suggestion words of the design. */
const MESSAGES: ProposalMessages = {
  noQuote: 'A ' + TEXTS.suggestionNoun + ' needs the text it replaces.',
  quoteNotFound: 'The text to replace is not in the ' + TEXTS.noun + '.',
  unknown: (id) => 'No ' + TEXTS.suggestionNoun + ' ' + id + '.',
  notPending: (id, state) => TEXTS.suggestionNoun.charAt(0).toUpperCase() + TEXTS.suggestionNoun.slice(1) + ' ' + id + ' is ' + state + ', not pending.',
  changed: 'The text this ' + TEXTS.suggestionNoun + ' replaces has changed, so it can no longer be applied as it stands.',
}

// -- the stored form -------------------------------------------------------------------------------------------------------

/**
 * An object with its keys in the order the design lists them for its path, and no key the design does not list. An object whose path the
 * design does not list is kept as it is (claims, sources and so on are carried, not read). Used when a file is read; what is written is what
 * the code built, as it always was.
 */
function ordered(value: unknown, path: string): unknown {
  if (Array.isArray(value)) return value.map((v) => ordered(v, path + '[]'))
  if (!isRecord(value)) return value
  const keys = TEXTS.keys[path]
  if (!keys) return value
  const out: Record<string, unknown> = {}
  for (const key of keys) if (value[key] !== undefined) out[key] = ordered(value[key], path + '.' + key)
  return out
}

function orderedSnapshot(raw: Record<string, unknown>, meta: TextMeta): TextSnapshot {
  const out: Record<string, unknown> = {}
  for (const key of TEXTS.keys['snapshot'] ?? []) {
    if (key === 'meta') out[key] = meta
    else if (raw[key] !== undefined) out[key] = ordered(raw[key], 'snapshot.' + key)
  }
  return out as unknown as TextSnapshot
}

const metaFormat = defineFormat<TextMeta>({
  name: TEXTS.format.name,
  current: TEXTS.format.version,
  versionField: TEXTS.format.field,
  schema: {
    safeParse(raw) {
      const work: Record<string, unknown> = { ...(raw as Record<string, unknown>) }
      for (const [key, fallback] of Object.entries(TEXTS.format.defaults)) if (work[key] === undefined) work[key] = clone(fallback)
      const bad = (key: string, message: string) => ({ success: false as const, error: { issues: [{ path: [key], message }] } })
      for (const key of TEXTS.format.strings) if (typeof work[key] !== 'string') return bad(key, 'Expected text')
      for (const key of TEXTS.format.lists) if (!Array.isArray(work[key])) return bad(key, 'Expected a list')
      return { success: true as const, data: ordered(work, 'meta') as TextMeta }
    },
  },
  // ids of an old form are given the new one when a text is read, inside the same format version (\`parts.id_migration\`)
  settle: TEXTS.idMigrations.map((m) => (meta: TextMeta): TextMeta => migrateIds(meta, { list: m.list, prefix: m.prefix, make: (n, id) => fill(m.id, { n, id }), follow: m.follow })),
  keepUnknown: false,
  olderWithoutStep: 'accept',
})

const versionPath = (n: number): string => fill(TEXTS.files.versions, { n: String(n).padStart(4, '0') })
const versionParts = TEXTS.files.versions.split('{n}')
const isVersionPath = (path: string): boolean => path.startsWith(versionParts[0] ?? '') && path.endsWith(versionParts[1] ?? '')

const passagePath = (id: string): string => fill((TEXTS.passages as { file: string }).file, { id })

/** The files of a text. */
export function serializeText(bundle: TextBundle): TextFolder {
  const folder: TextFolder = { [TEXTS.files.text]: bundle.markdown }
  let meta = bundle.meta
  const passages = TEXTS.passages
  if (passages) {
    // a stored passage is kept in a file of its own, out of the metadata
    const sources = (Array.isArray(meta[passages.list]) ? meta[passages.list] : []) as Record<string, unknown>[]
    const lean = sources.map((s) => {
      if (s[passages.field] !== undefined) folder[passagePath(String(s['id']))] = s[passages.field] as string
      const { [passages.field]: _passage, ...rest } = s
      return rest
    })
    meta = { ...meta, [passages.list]: lean }
  }
  folder[TEXTS.files.meta] = JSON.stringify(meta, null, 2)
  bundle.snapshots.forEach((snapshot, i) => {
    folder[versionPath(i + 1)] = JSON.stringify(snapshot)
  })
  return folder
}

/** Reads the files of a text completely, or refuses with the reason. Nothing is partly loaded. */
export function loadText(folder: TextFolder): TextLoad {
  if (typeof folder[TEXTS.files.text] !== 'string') return { ok: false, reason: 'The folder has no ' + TEXTS.files.text + '.' }
  const metaText = folder[TEXTS.files.meta]
  if (typeof metaText !== 'string') return { ok: false, reason: 'The folder has no ' + TEXTS.files.meta + '.' }
  let raw: unknown
  try {
    raw = JSON.parse(metaText)
  } catch {
    return { ok: false, reason: TEXTS.files.meta + ' is not valid JSON.' }
  }
  const read = metaFormat.read(raw)
  if (!read.ok) return { ok: false, reason: read.reason }
  let meta = read.value
  const passages = TEXTS.passages
  if (passages) {
    // every source that had a passage when saved must have its file: a missing one is reported, not skipped
    const missing: string[] = []
    const sources = ((Array.isArray(meta[passages.list]) ? meta[passages.list] : []) as Record<string, unknown>[]).map((s) => {
      if (passages.needsFileWhen === undefined || s[passages.needsFileWhen] === undefined) return s
      const passage = folder[passagePath(String(s['id']))]
      if (typeof passage !== 'string') {
        missing.push(passagePath(String(s['id'])))
        return s
      }
      return { ...s, [passages.field]: passage }
    })
    if (missing.length > 0) return { ok: false, reason: 'Stored source passages are missing: ' + missing.join(', ') + '.' }
    meta = { ...meta, [passages.list]: sources }
  }
  const snapshots: TextSnapshot[] = []
  for (const path of Object.keys(folder).filter(isVersionPath).sort()) {
    let parsed: unknown
    try {
      parsed = JSON.parse(folder[path] as string)
    } catch {
      return { ok: false, reason: path + ' is not valid JSON.' }
    }
    const s = isRecord(parsed) ? parsed : undefined
    if (!s || typeof s['markdown'] !== 'string' || typeof s['at'] !== 'string' || typeof s['kind'] !== 'string' || !TEXTS.snapshots.kinds.includes(s['kind'])) return { ok: false, reason: path + ' is not a readable snapshot.' }
    const inner = metaFormat.read(s['meta'])
    if (!inner.ok) return { ok: false, reason: path + ': ' + inner.reason }
    snapshots.push(orderedSnapshot(s, inner.value))
  }
  return { ok: true, bundle: { markdown: folder[TEXTS.files.text] as string, meta, snapshots } }
}

export interface TextRef {
  id: string
  title: string
  name?: string
}

export interface TextStore {
  list(): Promise<TextRef[]>
  load(id: string): Promise<TextBundle | undefined>
  save(id: string, bundle: TextBundle): Promise<void>
  remove(id: string): Promise<void>
  /** The small values kept next to the texts (the features): the same memory, under the design's setting key. */
  settings: SettingsStore
}

/** The store on any memory adapter, under the keys the design gives. */
export function createTextStore(memory: MemoryAdapter): TextStore {
  const recordKey = (id: string): string => fill(TEXTS.storedAt.record, { id })
  const settingKey = (key: string): string => fill(TEXTS.storedAt.setting, { key })
  async function readIndex(): Promise<TextRef[]> {
    const raw = await memory.get(TEXTS.storedAt.index)
    return Array.isArray(raw) ? (raw as TextRef[]).filter((r) => r && typeof r.id === 'string' && typeof r.title === 'string') : []
  }
  return {
    list: readIndex,
    async load(id) {
      const raw = await memory.get(recordKey(id))
      if (!raw || typeof raw !== 'object') return undefined
      const loaded = loadText(raw as TextFolder)
      if (!loaded.ok) throw new Error('The ' + TEXTS.noun + ' ' + id + ' could not be read: ' + loaded.reason)
      return loaded.bundle
    },
    async save(id, bundle) {
      await memory.set(recordKey(id), serializeText(bundle))
      const index = await readIndex()
      const ref: TextRef = { id, title: bundle.meta.title, name: bundle.meta.name }
      await memory.set(TEXTS.storedAt.index, index.some((r) => r.id === id) ? index.map((r) => (r.id === id ? ref : r)) : [...index, ref])
    },
    async remove(id) {
      await memory.delete(recordKey(id))
      await memory.set(TEXTS.storedAt.index, (await readIndex()).filter((r) => r.id !== id))
    },
    settings: {
      async getSetting(key) {
        return memory.get(settingKey(key))
      },
      async setSetting(key, value) {
        if (value === undefined) await memory.delete(settingKey(key))
        else await memory.set(settingKey(key), value)
      },
    },
  }
}

// -- sections: the headings of the text -------------------------------------------------------------------------------------

/** The sections of a text now (the shared \`reconcileHeadingSections\` part): an id is kept for a heading that is unchanged, or the one heading that was renamed. */
function sectionsOf(previous: readonly TextSection[], markdown: string): TextSection[] {
  if (!TEXTS.sectionsFromHeadings) return previous as TextSection[]
  return reconcileHeadingSections<TextSection>(previous, markdown, { freshReview: { state: 'clean' } }).sections
}

/** The records that quote the text and the links follow the words (the shared \`parts.quoted_records\`): no model. */
function followText(meta: TextMeta, changedSections: readonly string[], markdown: string): TextMeta {
  const f = TEXTS.follow
  if (!f) return meta
  let out = meta
  const linksOf = (m: TextMeta): never => (Array.isArray(m[f.links?.list ?? '']) ? m[f.links?.list ?? ''] : []) as never
  if (f.links) out = { ...out, [f.links.list]: dropStaleProposedLinks(linksOf(out), changedSections, { originField: f.links.originField, proposed: f.links.proposed, sectionType: f.links.sectionType }) }
  if (f.claims) {
    const followed = followQuotedRecords((Array.isArray(out[f.claims.list]) ? out[f.claims.list] : []) as { id: string }[], markdown, { quoteField: f.claims.quoteField, positionField: f.claims.positionField, keptField: f.claims.keptField })
    out = { ...out, [f.claims.list]: followed.records, ...(f.links ? { [f.links.list]: dropLinksTo(linksOf(out), followed.gone) } : {}) }
  }
  return out
}

const titleOf = (sections: readonly TextSection[]): string | undefined => (TEXTS.sectionsFromHeadings ? titleFromSections(sections) : undefined)

// -- snapshots ---------------------------------------------------------------------------------------------------------

const lookup = (item: unknown, path: string): unknown => path.split('.').reduce<unknown>((o, k) => (isRecord(o) ? o[k] : undefined), item)

/** The counts a snapshot records: the ones the design counts, and the ones that are always 0. */
function readinessOf(meta: TextMeta): Record<string, number> {
  const out: Record<string, number> = {}
  for (const r of TEXTS.snapshots.readiness) {
    if (r.count === 0) out[r.key] = 0
    else if ('claims' in r.count) {
      const counts = claimReadiness((meta['claims'] ?? []) as never, (meta['sources'] ?? []) as never)
      out[r.key] = r.count.claims === 'unsourced' ? counts.unsourced : counts.doubtful
    } else {
      const list = meta[r.count.in]
      const where = r.count.where
      const equals = r.count.equals
      out[r.key] = Array.isArray(list) ? list.filter((x) => lookup(x, where) === equals).length : 0
    }
  }
  return out
}

/** A snapshot is a frozen deep copy: later edits to the working text cannot change it. */
function snapshotOf(kind: string, markdown: string, meta: TextMeta, at: string, label?: string): TextSnapshot {
  const copy = clone(meta)
  return freezeDeep({ kind, label, at, markdown, meta: copy, readiness: readinessOf(copy) })
}

const retention = (): RetentionRule<TextSnapshot>[] =>
  TEXTS.snapshots.retention.map((r) => ({
    match: (s: TextSnapshot) => s.kind === r.kind && (r.label === undefined || s.label === r.label) && (r.notLabel === undefined || s.label !== r.notLabel),
    max: r.max,
  }))

// -- comments and suggestions follow the text ---------------------------------------------------------------------------------

/** Pending suggestions whose words are gone become stale, and ones that moved get their new place. */
const refreshSuggestions = (meta: TextMeta, text: string): TextMeta => ({ ...meta, suggestions: refreshProposals(meta.suggestions, text) })

/** A comment follows its words through an edit; one whose words are gone is marked outdated and keeps its own words. */
function refreshComments(meta: TextMeta, text: string): TextMeta {
  if (!meta.comments.some((c) => c.span)) return meta
  const comments = refreshAnchors(meta.comments, text, {
    rules: ['exact'],
    anchorOf: (c) => (c.span ? { quote: c.span.quote, start: c.span.start } : undefined),
    settle: (c, now) => {
      if (!c.span) return c
      if (!now.found) return c.outdated ? c : { ...c, outdated: true }
      return now.start === c.span.start && !c.outdated ? c : { ...c, outdated: undefined, span: { ...c.span, start: now.start, end: now.start + c.span.quote.length } }
    },
  })
  return { ...meta, comments }
}

const commentIdOf = (textId: string, n: number): string => fill(TEXTS.commentIdTemplate, { n, id: textId })

function nextCommentId(textId: string, existing: readonly { id: string }[]): string {
  let n = existing.length + 1
  while (existing.some((e) => e.id === commentIdOf(textId, n))) n++
  return commentIdOf(textId, n)
}

export interface TextsPorts {
  /** Where the texts are kept: the design's \`texts.store\`. */
  memory: MemoryAdapter
  /** The operator's environment, which can pin a feature. */
  env?: Readonly<Record<string, string | undefined>>
  now?: () => string
  /** The id of a new text, whole. Default: the design's prefix and eight characters of a random id. */
  newId?: () => string
}

export interface ProposeInput {
  quote: string
  replacement: string
  reason: string
  by: string
  model?: string
  /** Ids of the material (the design's marks_used) the suggestion writes in. */
  ideaIds?: string[]
  commentIds?: string[]
  sectionIds?: string[]
  /** Look for the quote from here on, so the first of several equal passages is not always the one meant. */
  from?: number
}

export interface HistoryRow {
  index: number
  kind: string
  label?: string
  at: string
  readiness: Record<string, number>
  /** What changed since the version before (only when the design says so). */
  change?: VersionChangeSummary
}

/** What a restore shows a person to approve: the version and a fingerprint bound to it and to the text it will replace. */
export type StagedRestoreView = StagedRestore

export function createTexts(ports: TextsPorts) {
  const store = createTextStore(ports.memory)
  const now = ports.now ?? ((): string => new Date().toISOString())
  const newId = ports.newId ?? ((): string => TEXTS.idPrefix + crypto.randomUUID().slice(0, 8))
  const features: Record<string, Features> = {}
  const defs: readonly FeatureDef[] = FEATURES
  for (const [key, group] of Object.entries(TEXTS.featureKeys)) features[key] = createFeatures({ defs: defs.filter((f) => group.features.includes(f.id)), store: store.settings, key, env: ports.env })
  const featuresOf = (id: string): Features => {
    const key = Object.keys(TEXTS.featureKeys).find((k) => (TEXTS.featureKeys[k] as { features: string[] }).features.includes(id))
    return features[key as string] as Features
  }

  const need = async (id: string): Promise<TextBundle> => {
    const b = await store.load(id)
    if (!b) throw new Error('No ' + TEXTS.noun + ' ' + id + '.')
    return b
  }

  /** The words changed: sections follow the headings, suggestions and comments follow their words, and a large change keeps the text as it was. */
  async function setText(id: string, markdown: string): Promise<TextBundle> {
    const before = await need(id)
    const sections = sectionsOf(before.meta.sections, markdown)
    const changed = TEXTS.sectionsFromHeadings ? changedSectionIds({ markdown: before.markdown, sections: before.meta.sections }, { markdown, sections }) : []
    const meta = followText(refreshComments(refreshSuggestions({ ...before.meta, sections, title: titleOf(sections) ?? before.meta.title }, markdown), markdown), changed, markdown)
    const snapshots = isLargeChange(before.markdown, markdown) ? addSnapshot(before.snapshots, snapshotOf(SAVED, before.markdown, before.meta, now(), TEXTS.snapshots.labels.beforeLargeChange), retention()) : before.snapshots
    const bundle: TextBundle = { ...before, markdown, meta, snapshots }
    await store.save(id, bundle)
    return bundle
  }

  const service = {
    /** The features, one object for each key they are kept under. Read a switch with \`.on(id)\`, change it with \`.set(id, value)\`. */
    features,

    async list(): Promise<TextRef[]> {
      return store.list()
    },

    async get(id: string): Promise<TextBundle> {
      return need(id)
    },

    async create(title: string, markdown = ''): Promise<string> {
      const id = newId()
      const meta = { [TEXTS.format.field]: TEXTS.format.version, id, title, ...clone(TEXTS.format.initial) } as unknown as TextMeta
      const sections = sectionsOf([], markdown)
      await store.save(id, { markdown, meta: { ...meta, title: titleOf(sections) ?? title, name: title, sections: TEXTS.sectionsFromHeadings ? sections : meta.sections }, snapshots: [] })
      return id
    },

    async updateText(id: string, markdown: string): Promise<TextBundle> {
      return setText(id, markdown)
    },

    /** Records a pending suggestion for a quote of the text. The text is not changed. */
    async propose(id: string, input: ProposeInput): Promise<{ ok: true; suggestion: TextSuggestion } | Refusal> {
      const b = await need(id)
      const r = proposeReplacement<TextSuggestion>(b.meta.suggestions, b.markdown, {
        quote: input.quote,
        replacement: input.replacement,
        from: input.from,
        idPrefix: TEXTS.suggestionIdPrefix,
        messages: MESSAGES,
        make: (base) => ({
          id: base.id,
          span: base.span,
          replacement: base.replacement,
          reason: input.reason,
          proposedBy: input.by,
          ...(input.model ? { model: input.model } : {}),
          ...(TEXTS.marksUsed && input.ideaIds && input.ideaIds.length > 0 ? { [TEXTS.marksUsed.idsField]: input.ideaIds } : {}),
          ...(input.commentIds && input.commentIds.length > 0 ? { commentIds: input.commentIds } : {}),
          ...(input.sectionIds && input.sectionIds.length > 0 ? { sectionIds: input.sectionIds } : {}),
          state: 'pending',
          createdAt: now(),
        }),
      })
      if (!r.ok) return { ok: false, reason: r.reason }
      await store.save(id, { ...b, meta: { ...b.meta, suggestions: r.list } })
      return { ok: true, suggestion: r.proposal }
    },

    /** Accepts a pending suggestion, with the person's own words when \`edited\` is given. The version before is kept first. */
    async accept(id: string, suggestionId: string, edited?: string): Promise<{ ok: true; bundle: TextBundle } | Refusal> {
      const b = await need(id)
      const r = acceptProposal(b.meta.suggestions, b.markdown, suggestionId, edited, MESSAGES)
      if (!r.ok) return { ok: false, reason: r.reason }
      const s = r.accepted
      // what the suggestion was written to fix is closed by accepting it
      const comments = b.meta.comments.map((c) => (s.commentIds?.includes(c.id) && c.state === 'open' ? { ...c, state: 'addressed', suggestionId: s.id } : c))
      const sections = b.meta.sections.map((sec) => (s.sectionIds?.includes(sec.id) && sec.review.state === 'needs_review' ? { ...sec, review: { state: 'clean', setBy: 'writer' } } : sec))
      // the material the suggestion wrote in is marked used, with the section that held its place
      const used = TEXTS.marksUsed
      const written = used
        ? { [used.list]: markItemsUsed((b.meta[used.list] ?? []) as { id: string }[], s[used.idsField] as string[] | undefined, { stateField: used.stateField, state: used.state, ...(used.sectionField ? { whereField: used.sectionField, where: sectionAt(b.meta.sections, r.at)?.id } : {}) }) }
        : {}
      const meta: TextMeta = { ...b.meta, suggestions: r.list, ...written, comments, sections }
      const snapshots = addSnapshot(b.snapshots, snapshotOf(SAVED, b.markdown, b.meta, now(), TEXTS.snapshots.labels.beforeAccept), retention())
      await store.save(id, { ...b, meta, snapshots })
      return { ok: true, bundle: await setText(id, r.text) }
    },

    async reject(id: string, suggestionId: string): Promise<{ ok: true } | Refusal> {
      const b = await need(id)
      const r = rejectProposal(b.meta.suggestions, suggestionId, MESSAGES)
      if (!r.ok) return { ok: false, reason: r.reason }
      await store.save(id, { ...b, meta: { ...b.meta, suggestions: r.list } })
      return { ok: true }
    },

    /** Changes the words of a pending suggestion: the first step of an edited accept. */
    async editSuggestion(id: string, suggestionId: string, replacement: string): Promise<{ ok: true } | Refusal> {
      const b = await need(id)
      const r = editProposal(b.meta.suggestions, suggestionId, replacement, MESSAGES)
      if (!r.ok) return { ok: false, reason: r.reason }
      await store.save(id, { ...b, meta: { ...b.meta, suggestions: r.list } })
      return { ok: true }
    },

    /** A comment on the sentence or the highlighted words; it is found again by its words after the text changes. */
    async addComment(id: string, range: { start: number; end: number }, text: string): Promise<{ ok: true; comment: TextComment } | Refusal> {
      const b = await need(id)
      const body = text.trim()
      if (!body) return { ok: false, reason: 'A comment needs some text.' }
      const unit = textUnitAt(b.markdown, range.start, range.end)
      if (!unit) return { ok: false, reason: 'Click in the text, or highlight what the comment is about.' }
      const comment: TextComment = { id: nextCommentId(b.meta.id, b.meta.comments), articleId: b.meta.id, text: body, state: 'open', conflictsWith: [], origin: TEXTS.commentOrigin, span: { start: unit.start, end: unit.end, quote: unit.quote }, capturedAt: now() }
      await store.save(id, { ...b, meta: { ...b.meta, comments: [...b.meta.comments, comment] } })
      return { ok: true, comment }
    },

    async setCommentState(id: string, commentId: string, state: string): Promise<void> {
      const b = await need(id)
      if (!b.meta.comments.some((c) => c.id === commentId)) throw new Error('No comment ' + commentId + '.')
      await store.save(id, { ...b, meta: { ...b.meta, comments: b.meta.comments.map((c) => (c.id === commentId ? { ...c, state } : c)) } })
    },

    /** Saves the text as it is now as a named version. */
    async saveVersion(id: string, label?: string): Promise<void> {
      const b = await need(id)
      await store.save(id, { ...b, snapshots: addSnapshot(b.snapshots, snapshotOf(SAVED, b.markdown, b.meta, now(), label?.trim() || TEXTS.snapshots.labels.saved), retention()) })
    },

    /** A dated, frozen snapshot of the last kind: kept for ever. */
    async publish(id: string, label?: string): Promise<TextBundle> {
      const b = await need(id)
      const next: TextBundle = { ...b, meta: { ...b.meta, status: TEXTS.snapshots.publishedStatus }, snapshots: [...b.snapshots, snapshotOf(PUBLISHED, b.markdown, b.meta, now(), label)] }
      await store.save(id, next)
      return next
    },

    /** Every version, newest first. */
    async history(id: string): Promise<HistoryRow[]> {
      const b = await need(id)
      return b.snapshots
        .map((s, index) => ({
          index,
          kind: s.kind,
          label: s.label,
          at: s.at,
          readiness: s.readiness,
          ...(TEXTS.snapshots.historyChange ? { change: summarizeVersionChange(index === 0 ? undefined : (b.snapshots[index - 1] as unknown as VersionChangeSide), s as unknown as VersionChangeSide) } : {}),
        }))
        .reverse()
    },

    async getVersion(id: string, index: number): Promise<TextSnapshot> {
      const snapshot = (await need(id)).snapshots[index]
      if (!snapshot) throw new Error('No version ' + index + '.')
      return snapshot
    },

    async renameVersion(id: string, index: number, label: string): Promise<{ ok: true } | Refusal> {
      const b = await need(id)
      const snapshot = b.snapshots[index]
      if (!snapshot) return { ok: false, reason: 'No version ' + index + '.' }
      if (snapshot.kind === PUBLISHED) return { ok: false, reason: 'A ' + PUBLISHED + ' version is frozen.' }
      const relabelled = relabelSnapshot(b.snapshots, index, label)
      if (!relabelled.ok) return { ok: false, reason: relabelled.reason }
      await store.save(id, { ...b, snapshots: relabelled.list })
      return { ok: true }
    },

    /** What an approval of restoring a version shows and signs. */
    async stageRestore(id: string, index: number): Promise<StagedRestoreView> {
      const b = await need(id)
      const r = await stageRestore(b.snapshots, index, b.markdown)
      if (!r.ok) throw new Error(r.reason)
      return r.staged
    },

    /**
     * Makes an older version the working text; nothing is rewritten in the history. The text as it is now is saved first. With the restore
     * feature on, it waits for an approval: pass the fingerprint of \`stageRestore\`.
     */
    async restore(id: string, index: number, approvedFingerprint?: string): Promise<TextBundle> {
      const b = await need(id)
      if (!b.snapshots[index]) throw new Error('No version ' + index + '.')
      if ((await featuresOf(TEXTS.snapshots.restoreFeature).on(TEXTS.snapshots.restoreFeature)) === true && !(await restoreApproved(b.snapshots, index, b.markdown, approvedFingerprint))) {
        throw new Error('Restoring an earlier version needs your approval first.')
      }
      const r = restoreVersion<TextSnapshot, TextBundle>(b.snapshots, index, {
        present: snapshotOf(SAVED, b.markdown, b.meta, now(), TEXTS.snapshots.labels.beforeRestore),
        rules: retention(),
        restore: (snapshot) => {
          const meta: TextMeta = { ...clone(snapshot.meta), status: TEXTS.format.initial['status'] as string }
          for (const key of TEXTS.snapshots.keepOnRestore) meta[key] = b.meta[key]
          return { markdown: snapshot.markdown, meta, snapshots: [] }
        },
      })
      if (!r.ok) throw new Error(r.reason)
      const next: TextBundle = { ...r.working, snapshots: r.list }
      await store.save(id, next)
      return next
    },

    /** What a person has switched, for one key the features are kept under: a budget at 0 is left out where the design says 0 means none. */
    async permissions(key: string): Promise<Record<string, boolean | string | number>> {
      const group = TEXTS.featureKeys[key]
      const set = features[key]
      if (!group || !set) throw new Error('"' + key + '" is not a key the features are kept under.')
      const out: Record<string, boolean | string | number> = {}
      for (const state of await set.states()) {
        if (group.omitZeroBudgets && state.value === 0) continue
        out[state.id] = state.value
      }
      return out
    },
  }

  // Calls on one text run one after another; calls on different texts run together; reads never wait.
  return serializeByKey(service, { readOnly: TEXTS.readOnly })
}

export type Texts = ReturnType<typeof createTexts>`

const FEATURE_KEYS_TYPE = '  featureKeys: Record<string, { features: string[]; omitZeroBudgets: boolean }>\n'
const SCHEMA_TYPE = '  /** The fields of the stored records, when the design gives them (`parts.record_fields`). */\n  schema?: FieldSchema\n'

// the plain check (text and lists named by the design) and what replaces it when the design gives the fields of its records
const PLAIN_CHECK = String.raw`      for (const key of TEXTS.format.strings) if (typeof work[key] !== 'string') return bad(key, 'Expected text')
      for (const key of TEXTS.format.lists) if (!Array.isArray(work[key])) return bad(key, 'Expected a list')
      return { success: true as const, data: ordered(work, 'meta') as TextMeta }`
const SCHEMA_CHECK = String.raw`      // the fields of the records are checked by the design's schema, with the words a zod schema gives (\`parts.record_fields\`)
      void bad
      const read = fieldsFormatSchema<Record<string, unknown>>(TEXTS.schema as FieldSchema).safeParse(work)
      return read.success ? { success: true as const, data: ordered(read.data, 'meta') as TextMeta } : read`

const UNREADABLE_LOAD = "      if (!loaded.ok) throw new Error('The ' + TEXTS.noun + ' ' + id + ' could not be read: ' + loaded.reason)"

export function textsFile(d: AppDesign, header: string): string {
  const schema = d.texts!.schema !== undefined
  let core = schema ? CORE.replace(PLAIN_CHECK, SCHEMA_CHECK) : CORE
  let types = schema ? TYPES.replace(FEATURE_KEYS_TYPE, FEATURE_KEYS_TYPE + SCHEMA_TYPE) : TYPES
  if (d.texts!.unreadable !== undefined) {
    // the words of the refusal come from the design (`texts.unreadable`)
    types = types.replace('  noun: string\n', '  noun: string\n  /** The words when a stored text cannot be read (`{noun}`, `{id}`, `{reason}`). */\n  unreadable?: string\n')
    core = core.replace(UNREADABLE_LOAD, "      if (!loaded.ok) throw new Error(fill(TEXTS.unreadable ?? '', { noun: TEXTS.noun, id, reason: loaded.reason }))")
  }
  const code = `/** What the design says about the store of texts. */\n${config(d)}\n\n${types}\n\n${core}`
  // the generated code writes a backtick-free, ${}-free body; the two doc comments above escape nothing
  const body = code.replace(/\\`/g, '`')
  return assemble(header, body, [
    value(RT, 'addSnapshot'), value(RT, 'changedSectionIds'), value(RT, 'dropLinksTo'), value(RT, 'dropStaleProposedLinks'), value(RT, 'followQuotedRecords'), value(RT, 'claimReadiness'), value(RT, 'summarizeVersionChange'), value(RT, 'createFeatures'), value(RT, 'defineFormat'), value(RT, 'editProposal'), value(RT, 'freezeDeep'), value(RT, 'acceptProposal'),
    value(RT, 'isLargeChange'), value(RT, 'markItemsUsed'), value(RT, 'sectionAt'), value(RT, 'migrateIds'), value(RT, 'proposeReplacement'), value(RT, 'reconcileHeadingSections'), value(RT, 'refreshAnchors'), value(RT, 'refreshProposals'), value(RT, 'rejectProposal'), value(RT, 'relabelSnapshot'),
    value(RT, 'restoreApproved'), value(RT, 'restoreVersion'), value(RT, 'serializeByKey'), value(RT, 'stageRestore'), value(RT, 'textUnitAt'), value(RT, 'titleFromSections'),
    type(RT, 'MemoryAdapter'), type(RT, 'SettingsStore'), type(RT, 'Features'), type(RT, 'FeatureDef'), type(RT, 'ProposalMessages'), type(RT, 'ProposalState'), type(RT, 'RetentionRule'), type(RT, 'StagedRestore'), type(RT, 'VersionChangeSide'), type(RT, 'VersionChangeSummary'),
    value('./features.js', 'FEATURES'),
    ...(schema ? [value(RT, 'fieldsFormatSchema'), type(RT, 'FieldSchema')] : []),
  ])
}

export function textsTestFile(d: AppDesign, header: string): string {
  const t = d.texts!
  const restoreKey = Object.entries(t.feature_keys).find(([, g]) => g.features.includes(t.snapshots.restore_feature))![0]
  const code = String.raw`const AT = '2026-01-01T00:00:00.000Z'
const make = (env: Record<string, string> = {}) => {
  const memory = new InMemoryAdapter()
  let n = 0
  const svc = createTexts({ memory, env, now: () => AT, newId: () => TEXTS.idPrefix + 't' + ++n })
  return { memory, svc }
}
const BODY = 'The cat sat on the mat. The dog ran home. The bird sang.'

describe('texts', () => {
  it('keeps a text under the keys the design gives, with the format version, and lists it', async () => {
    const { memory, svc } = make()
    const id = await svc.create('Pets', BODY)
    const folder = (await memory.get(TEXTS.storedAt.record.replace('{id}', id))) as Record<string, string>
    expect(Object.keys(folder).sort()).toEqual([TEXTS.files.meta, TEXTS.files.text].sort())
    expect(folder[TEXTS.files.text]).toBe(BODY)
    expect(JSON.parse(folder[TEXTS.files.meta] as string)[TEXTS.format.field]).toBe(TEXTS.format.version)
    expect(await memory.get(TEXTS.storedAt.index)).toEqual([{ id, title: 'Pets', name: 'Pets' }])
    expect(await svc.list()).toEqual([{ id, title: 'Pets', name: 'Pets' }])
    await expect(svc.get('nope')).rejects.toThrow('No ' + TEXTS.noun + ' nope.')
  })

  it('a suggestion changes nothing until it is accepted; an edited accept keeps the person\'s words; a rejected or stale one cannot be accepted', async () => {
    const { svc } = make()
    const id = await svc.create('Pets', BODY)
    const a = await svc.propose(id, { quote: 'The cat sat on the mat.', replacement: 'A cat sat.', reason: 'shorter', by: 'assistant' })
    const b = await svc.propose(id, { quote: 'The dog ran home.', replacement: 'A dog ran.', reason: 'shorter', by: 'assistant' })
    const c = await svc.propose(id, { quote: 'The bird sang.', replacement: 'A bird sang.', reason: 'shorter', by: 'assistant' })
    if (!a.ok || !b.ok || !c.ok) throw new Error('propose failed')
    expect((await svc.get(id)).markdown).toBe(BODY)
    expect((await svc.accept(id, a.suggestion.id)).ok).toBe(true)
    expect((await svc.get(id)).markdown.startsWith('A cat sat.')).toBe(true)
    // the later ones moved with the text
    expect((await svc.get(id)).meta.suggestions.map((s) => s.state)).toEqual(['accepted', 'pending', 'pending'])
    expect((await svc.reject(id, b.suggestion.id)).ok).toBe(true)
    expect(await svc.accept(id, b.suggestion.id)).toEqual({ ok: false, reason: 'Suggestion ' + b.suggestion.id + ' is rejected, not pending.' })
    expect(await svc.accept(id, 'zz')).toEqual({ ok: false, reason: 'No ' + TEXTS.suggestionNoun + ' zz.' })
    expect((await svc.editSuggestion(id, c.suggestion.id, 'My own words.')).ok).toBe(true)
    expect((await svc.accept(id, c.suggestion.id, 'My own words.')).ok).toBe(true)
    expect((await svc.get(id)).meta.suggestions.map((s) => s.state)).toEqual(['accepted', 'rejected', 'accepted'])
    // the text a suggestion replaces is gone: it goes stale and cannot be applied
    const d = await svc.propose(id, { quote: 'A cat sat.', replacement: 'Cats sat.', reason: 'r', by: 'writer' })
    if (!d.ok) throw new Error('propose failed')
    await svc.updateText(id, 'Something else entirely.')
    expect((await svc.get(id)).meta.suggestions.at(-1)?.state).toBe('stale')
    expect((await svc.accept(id, d.suggestion.id)).ok).toBe(false)
    expect(await svc.propose(id, { quote: 'not in the text', replacement: 'x', reason: 'r', by: 'writer' })).toEqual({ ok: false, reason: 'The text to replace is not in the ' + TEXTS.noun + '.' })
  })

  it('a comment follows its words, and is kept (marked outdated) when they are gone', async () => {
    const { svc } = make()
    const id = await svc.create('Pets', BODY)
    const added = await svc.addComment(id, { start: 30, end: 30 }, '  check this  ')
    if (!added.ok) throw new Error(added.reason)
    expect(added.comment.span?.quote).toBe('The dog ran home.')
    expect(added.comment.text).toBe('check this')
    await svc.updateText(id, 'Intro. ' + BODY)
    expect((await svc.get(id)).meta.comments[0]?.span?.start).toBe(BODY.indexOf('The dog ran home.') + 7)
    await svc.updateText(id, 'Nothing left.')
    expect((await svc.get(id)).meta.comments[0]).toMatchObject({ outdated: true, text: 'check this' })
    expect(await svc.addComment(id, { start: 0, end: 0 }, '   ')).toEqual({ ok: false, reason: 'A comment needs some text.' })
    await svc.setCommentState(id, added.comment.id, 'dismissed')
    expect((await svc.get(id)).meta.comments[0]?.state).toBe('dismissed')
  })

  it('saves versions under the design\'s rules, restores one after saving the present text, and never rewrites the history', async () => {
    const { svc } = make()
    const id = await svc.create('Pets', 'one')
    await svc.updateText(id, 'two')
    await svc.saveVersion(id)
    await svc.updateText(id, 'three')
    await svc.saveVersion(id, '  kept  ')
    expect((await svc.history(id)).map((h) => h.label)).toEqual(['kept', TEXTS.snapshots.labels.saved])
    await svc.publish(id, 'v1')
    expect((await svc.get(id)).meta.status).toBe(TEXTS.snapshots.publishedStatus)
    expect((await svc.renameVersion(id, 2, 'x')).ok).toBe(false)
    const before = (await svc.history(id)).length
    const restored = await svc.restore(id, 0)
    expect(restored.markdown).toBe('two')
    expect(restored.snapshots.at(-1)?.label).toBe(TEXTS.snapshots.labels.beforeRestore)
    expect((await svc.history(id)).length).toBe(before + 1)
    await expect(svc.restore(id, 99)).rejects.toThrow('No version 99.')
    // the oldest of a kind that has a limit is dropped, a published one never
    const limit = TEXTS.snapshots.retention[0]?.max ?? 1
    for (let i = 0; i < limit + 3; i++) await svc.saveVersion(id, 'again ' + i)
    const rows = await svc.history(id)
    expect(rows.filter((r) => r.kind === SAVED_KIND && r.label?.startsWith('again')).length).toBeLessThanOrEqual(limit)
    expect(rows.some((r) => r.kind === PUBLISHED_KIND)).toBe(true)
  })

  it('restoring waits for an approval while the restore feature is on, bound to the version and to the text it replaces; it is off until a person turns it on', async () => {
    const { svc } = make()
    const id = await svc.create('Pets', 'one')
    await svc.updateText(id, 'two')
    await svc.saveVersion(id)
    expect(await svc.features[@@RESTORE_KEY@@]!.on(TEXTS.snapshots.restoreFeature)).toBe(false)
    expect((await svc.restore(id, 0)).markdown).toBe('two')
    expect((await svc.features[@@RESTORE_KEY@@]!.set(TEXTS.snapshots.restoreFeature, true)).ok).toBe(true)
    await expect(svc.restore(id, 0)).rejects.toThrow('needs your approval')
    const staged = await svc.stageRestore(id, 0)
    await svc.updateText(id, 'changed after staging')
    await expect(svc.restore(id, 0, staged.fingerprint)).rejects.toThrow('needs your approval')
    const again = await svc.stageRestore(id, 0)
    expect((await svc.restore(id, 0, again.fingerprint)).markdown).toBe('two')
    expect((await svc.features[@@RESTORE_KEY@@]!.set(TEXTS.snapshots.restoreFeature, false)).ok).toBe(true)
    expect((await svc.restore(id, 0)).markdown).toBe('two')
  })

  it('runs the calls on one text one after another, so none is lost', async () => {
    const { svc } = make()
    const id = await svc.create('Pets', BODY)
    const results = await Promise.all([svc.addComment(id, { start: 0, end: 0 }, 'a'), svc.addComment(id, { start: 30, end: 30 }, 'b'), svc.addComment(id, { start: 50, end: 50 }, 'c')])
    expect(results.every((r) => r.ok)).toBe(true)
    expect((await svc.get(id)).meta.comments.map((c) => c.text)).toEqual(['a', 'b', 'c'])
  })

  it('refuses a file of a newer format with the reason that says to update, and one that is damaged', async () => {
    const { memory, svc } = make()
    const id = await svc.create('Pets', BODY)
    const key = TEXTS.storedAt.record.replace('{id}', id)
    const folder = (await memory.get(key)) as Record<string, string>
    const meta = JSON.parse(folder[TEXTS.files.meta] as string)
    await memory.set(key, { ...folder, [TEXTS.files.meta]: JSON.stringify({ ...meta, [TEXTS.format.field]: TEXTS.format.version + 1 }) })
    await expect(svc.get(id)).rejects.toThrow('is format version ' + (TEXTS.format.version + 1) + ', newer than this app understands')
    await memory.set(key, { ...folder, [TEXTS.files.meta]: '{' })
    await expect(svc.get(id)).rejects.toThrow('is not valid JSON')
    await memory.set(key, { [TEXTS.files.text]: 'x' })
    await expect(svc.get(id)).rejects.toThrow('has no ' + TEXTS.files.meta)
  })

  it('reads each feature through its own key: defaults at first, then the person\'s choice, and a budget at 0 means none', async () => {
    const { memory, svc } = make()
    for (const [key, group] of Object.entries(TEXTS.featureKeys)) {
      const read = await svc.permissions(key)
      expect(Object.keys(read).every((id) => group.features.includes(id))).toBe(true)
      for (const id of group.features) {
        const row = (await svc.features[key]!.settings()).find((r) => r.id === id)!
        if (group.omitZeroBudgets && row.value === 0) expect(read[id]).toBeUndefined()
        else expect(read[id]).toBe(row.value)
      }
      const first = group.features[0] as string
      const row = (await svc.features[key]!.settings()).find((r) => r.id === first)!
      if (row.kind === 'switch') {
        expect((await svc.features[key]!.set(first, !row.value)).ok).toBe(true)
        expect(await memory.get(TEXTS.storedAt.setting.replace('{key}', key))).toEqual({ [first]: !row.value })
        expect((await svc.permissions(key))[first]).toBe(!row.value)
      }
    }
    await expect(svc.permissions('nope')).rejects.toThrow('is not a key')
  })
})
`.replace(/@@RESTORE_KEY@@/g, JSON.stringify(restoreKey))
  const withKinds = `const SAVED_KIND = TEXTS.snapshots.kinds[0]\nconst PUBLISHED_KIND = TEXTS.snapshots.kinds[TEXTS.snapshots.kinds.length - 1]\n${code}`
  void lit
  return assemble(header, withKinds, [
    value('../src/texts.js', 'createTexts'), value('../src/texts.js', 'TEXTS'), value('vitest', 'describe'), value('vitest', 'expect'), value('vitest', 'it'), value(RT, 'InMemoryAdapter'),
  ])
}

/** The files of a design's texts; none for a design without. */
export function textsFiles(d: AppDesign, header: string): SectionFile[] {
  if (!d.texts) return []
  return [
    { path: 'src/texts.ts', content: textsFile(d, header) },
    { path: 'test/texts.test.ts', content: textsTestFile(d, header) },
  ]
}
