// @vitest-environment node
// G6 proof for Write (plans/step_g_work_queue.md item 17, completion criterion 3): the article store of Aielia Write generated from a design
// (test/fixtures/write-proof/write-proof.app.json, the `texts` section) and run next to the hand-written one on the same operations.
//
// How it works. Each scenario is written once against a small `Side` interface and run twice, on an in-memory store each, with a clock that
// is the same on both sides:
//   (1) Aielia's writer: ArticleService over createMemoryAdapterArticleStore (packages/aielia/src/writer, read from source, not from dist),
//       queued with serializeByArticle, features from write-permissions.ts. Model steps are not exercised (`analyze: false`); a suggestion
//       is proposed by `proposeSuggestion`, the function every model suggestion goes through.
//   (2) the project generated from the design (src/texts.ts), imported from a temporary copy of it.
// Every step records what it returned and a dump of everything the store holds (every key, every file of every article, as text); the
// two traces must be equal, which is byte for byte equality of the stored records. The pinned fixtures of
// packages/aielia/src/writer/stored-formats.test.ts (copied below, with their source named) are the oracle for the shapes.
//
// | Aspect                                                              | Result                                                                |
// |---------------------------------------------------------------------|-----------------------------------------------------------------------|
// | generated project typechecks, builds, passes its own tests          | equal (tsc, tsc build, its 8 tests in test/texts.test.ts)             |
// | design validates; exports refuse it (not supported in a framework)  | equal to the other sections                                           |
// | stored keys (writer:article:<id>, writer:index, writer:setting:*)   | byte equal                                                            |
// | article.md, article.meta.json (2-space JSON, key order) after create, edit, reconcile of headings | byte equal                                    |
// | sections from headings: the shared `text_sections` part, used by Aielia (article-sections.ts) and the generated store | equal (same part, pinned by write-wave7-pins) |
// | pinned fixture (stored-formats.test.ts): re-saved meta and 2 snapshot files | byte equal to the oracle text                                |
// | refusals of a damaged or newer file (reason text)                   | equal for: no text, no meta, bad JSON, newer, bad snapshot, a damaged record (table below: the same words) |
// | suggestions: propose, accept, edited accept, reject, edit, stale, overlap, shift, from, refusals | equal (results, reasons, stored bytes)       |
// | accept closes the comment it addressed and clears a section's review | equal                                                                |
// | anchors: comment found again, moved, outdated, cleared; equal passages; selection and sentence units | equal (stored bytes)                       |
// | versions: save, trim, default label, large-change checkpoint, publish, history, get, rename, restore keeps comments | equal (rows, bytes)                |
// | retention: 24 saved + 33 "Autosaved" versions; published kept       | equal (same versions dropped)                                         |
// | restore behind the default-off feature: refuse, stage, void after a change, approve, off again | equal (fingerprints, reasons, bytes)                  |
// | permissions: defaults, set, missing field read as default, budget 0 omitted | equal                                                         |
// | spend cap: 0 refused, any positive number taken, no upper limit (`min_exclusive`, `no_max`) | equal (results, reasons)                      |
// | serialised per-article queue: same final bytes under concurrent calls; a call on another article does not wait; a read does not wait | equal                 |
// | DIFFERENCES, pinned below so a change shows (see "differences" at the end)                                                                          |
// |   damaged permissions record (one field wrong)                       | intentional: Aielia reads the whole record as damaged, the feature part per field |
// | old ids wc1 / wx1 migrated on load, references followed, safe to run again (`id_migrations`) | byte equal                                                  |
// | accept marks the ideas the suggestion carries as used, with their section (`marks_used`) | byte equal                                                   |
// | source passages in sources/<id>.txt, read back, refused when missing (`passages`)  | byte equal; same reason                                       |
// | an edit drops claims whose sentence went (not confirmed) with their links, moves the rest, drops proposed section links of a changed section (`follow`) | byte equal |
// | claims, sources, links, ideas, brief, style (and sections, comments, corrections, suggestions): validated when read, a damaged field refuses the text (`texts.schema`, `parts.record_fields`) | equal: wrong type, missing field, bad enum, number limit, extra field, nested and listed records, a fixed word; same words, same stored bytes |
// |   not matched: the wrapper of a refusal by the store ("Article a could not be read" / "The article a could not be read"; not changed, designs without schema keep their bytes), a field the schema strips is dropped on both sides, but a record kind with `unknown: reject` has no Aielia twin (Aielia uses strip everywhere); zod messages are English only | none found in the table |
// | history rows: the `change` summary (lines, sections, claims, sources); readiness counts of claims | equal (rows) / equal to computeReadiness |
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { validateDesign } from '@buildaharness/flow-spec/design'
import { InMemoryAdapter, type MemoryAdapter } from '@buildaharness/runtime'
import { generateFromFile, loadCatalogue, writeProject, GeneratorError, generateProject } from '../../app-generator/src/index.js'
import { REPO, libraryProblem, linkWorkspaceLibraries, tsc, vitest } from './support.js'
import { readFileSync } from 'node:fs'

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 })

const DESIGN = join(REPO, 'packages/proofs/fixtures/write-proof/write-proof.app.json')
const problem = libraryProblem()

// ---------------------------------------------------------------------------------------------------------------------------------
// The oracle: literal text of the pinned fixtures of packages/aielia/src/writer/stored-formats.test.ts (copied; keep them equal).
// ---------------------------------------------------------------------------------------------------------------------------------
const AT0 = '2026-11-01T10:00:00.000Z'
const META_TEXT = `{
  "formatVersion": 1,
  "id": "a-1a2b3c4d",
  "title": "Latency",
  "name": "Latency post",
  "status": "drafting",
  "sections": [
    {
      "id": "s1",
      "heading": "Latency",
      "level": 2,
      "order": 0,
      "span": {
        "start": 8,
        "end": 40
      },
      "review": {
        "state": "needs_review",
        "reason": "figure changed",
        "setBy": "resolver",
        "at": "${AT0}"
      }
    }
  ],
  "claims": [
    {
      "id": "c1",
      "sectionId": "s1",
      "quote": "The p99 was 18 ms.",
      "position": 20,
      "kind": "factual",
      "author": "model",
      "authorAt": "${AT0}",
      "confirmed": false,
      "sourceStatus": "supported",
      "check": {
        "ranAt": "${AT0}",
        "model": "m1",
        "reason": "matches the log",
        "claimText": "The p99 was 18 ms.",
        "sourceFingerprints": {
          "src1": "f1"
        }
      }
    }
  ],
  "sources": [
    {
      "id": "src1",
      "kind": "upload",
      "readAt": "${AT0}",
      "fingerprint": "f1",
      "trust": "normal",
      "freshness": "current"
    },
    {
      "id": "src2",
      "kind": "say_so",
      "trust": "lower",
      "freshness": "unchecked"
    }
  ],
  "links": [],
  "comments": [
    {
      "id": "wc1@a-1a2b3c4d",
      "articleId": "a-1a2b3c4d",
      "label": "C1",
      "reviewer": "Dana",
      "text": "check the figure",
      "state": "open",
      "conflictsWith": [],
      "origin": "reviewer",
      "span": {
        "start": 20,
        "end": 38,
        "quote": "The p99 was 18 ms."
      },
      "capturedAt": "${AT0}"
    }
  ],
  "corrections": [
    {
      "id": "wx1@a-1a2b3c4d",
      "articleId": "a-1a2b3c4d",
      "kind": "say_so",
      "trust": "lower",
      "note": "p99 is 41 ms after a re-run",
      "capturedAt": "${AT0}"
    }
  ],
  "suggestions": [
    {
      "id": "g1",
      "span": {
        "start": 20,
        "end": 38,
        "quote": "The p99 was 18 ms."
      },
      "replacement": "p99: 18 ms.",
      "reason": "shorter",
      "proposedBy": "assistant",
      "model": "m1",
      "commentIds": [
        "wc1@a-1a2b3c4d"
      ],
      "state": "pending",
      "createdAt": "${AT0}"
    },
    {
      "id": "g2",
      "span": {
        "start": 0,
        "end": 4,
        "quote": "Post"
      },
      "replacement": "Posts",
      "reason": "plural",
      "proposedBy": "writer",
      "state": "accepted",
      "createdAt": "${AT0}"
    },
    {
      "id": "g3",
      "span": {
        "start": 1,
        "end": 2,
        "quote": "x"
      },
      "replacement": "y",
      "reason": "r",
      "proposedBy": "assistant",
      "state": "stale",
      "createdAt": "${AT0}"
    },
    {
      "id": "g4",
      "span": {
        "start": 1,
        "end": 2,
        "quote": "x"
      },
      "replacement": "z",
      "reason": "r",
      "proposedBy": "assistant",
      "state": "rejected",
      "createdAt": "${AT0}"
    },
    {
      "id": "g5",
      "span": {
        "start": 1,
        "end": 2,
        "quote": "x"
      },
      "replacement": "w",
      "reason": "r",
      "proposedBy": "assistant",
      "state": "edited_accepted",
      "createdAt": "${AT0}"
    }
  ],
  "ideas": [],
  "scratchpad": "notes"
}`
const SNAPSHOT_TEXT = (kind: string): string => `{"kind":"${kind}","label":"first","at":"${AT0}","markdown":"# Post\\n","meta":${JSON.stringify(JSON.parse(META_TEXT))},"readiness":{"unsourcedFactualClaims":0,"staleOrUnsupportedClaims":0,"openComments":1,"sectionsNeedingReview":1}}`
const MD = '# Latency\n\nThe p99 was 18 ms.\n'
const fixtureFolder = (): Record<string, string> => ({ 'article.md': MD, 'article.meta.json': META_TEXT, 'sources/src1.txt': 'a passage', 'versions/0001.json': SNAPSHOT_TEXT('published'), 'versions/0002.json': SNAPSHOT_TEXT('checkpoint') })
const withMeta = (change: (m: Record<string, unknown>) => void): string => {
  const m = JSON.parse(META_TEXT) as Record<string, unknown>
  change(m)
  return JSON.stringify(m, null, 2)
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The two sides
// ---------------------------------------------------------------------------------------------------------------------------------
type Outcome = { ok: boolean; reason?: string }

interface Side {
  readonly memory: InMemoryAdapter
  /** Moves the clock on by one second: every step has its own time, equal on both sides. */
  tick(): void
  create(title: string, text: string): Promise<string>
  update(id: string, text: string): Promise<void>
  propose(id: string, input: { quote: string; replacement: string; reason: string; by: 'assistant' | 'writer'; model?: string; ideaIds?: string[]; commentIds?: string[]; sectionIds?: string[]; from?: number }): Promise<Outcome>
  accept(id: string, suggestionId: string, edited?: string): Promise<Outcome>
  reject(id: string, suggestionId: string): Promise<Outcome>
  editSuggestion(id: string, suggestionId: string, replacement: string): Promise<Outcome>
  addComment(id: string, range: { start: number; end: number }, text: string): Promise<Outcome>
  setCommentState(id: string, commentId: string, state: 'open' | 'addressed' | 'dismissed'): Promise<Outcome>
  saveVersion(id: string, label?: string): Promise<void>
  publish(id: string, label?: string): Promise<void>
  history(id: string): Promise<unknown>
  getVersion(id: string, index: number): Promise<unknown>
  renameVersion(id: string, index: number, label: string): Promise<Outcome>
  stageRestore(id: string, index: number): Promise<unknown>
  restore(id: string, index: number, fingerprint?: string): Promise<{ ok: boolean; reason?: string; markdown?: string }>
  /** `permission`: a feature of the permissions record, or the restore switch. */
  setFeature(id: string, value: boolean | number | string): Promise<unknown>
  permissions(): Promise<unknown>
  /** Everything the store holds, as text, key by key. */
  dump(): Promise<Record<string, string>>
  readonly ids: string[]
}

const failure = (e: unknown): { ok: false; reason: string } => ({ ok: false, reason: e instanceof Error ? e.message : String(e) })
const clock = (): { at: () => string; tick: () => void } => {
  let n = 0
  return { at: () => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString(), tick: () => void n++ }
}

/** One key of the memory as the text it is stored as: a folder (paths to text) with its paths in order, anything else as JSON. */
const asText = (value: unknown): string => {
  if (value === undefined) return '(absent)'
  if (value && typeof value === 'object' && !Array.isArray(value) && Object.values(value).every((v) => typeof v === 'string')) return JSON.stringify(Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))), null, 1)
  return JSON.stringify(value)
}

async function dumpOf(memory: MemoryAdapter, ids: readonly string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const key of ['writer:index', 'writer:setting:writer:permissions', 'writer:setting:writer:features', ...ids.map((i) => `writer:article:${i}`)]) out[key] = asText(await memory.get(key))
  return out
}

const PERMISSION_IDS = ['captureChat', 'autoCheck', 'recheckBeforePublish', 'spendCapUsd']

// Aielia's side ---------------------------------------------------------------------------------------------------------------------
type AieliaModules = {
  service: typeof import('../../aielia/src/writer/article-service.js')
  store: typeof import('../../aielia/src/writer/article-memory-store.js')
  folder: typeof import('../../aielia/src/writer/article-folder.js')
  suggestions: typeof import('../../aielia/src/writer/article-suggestions.js')
  permissions: typeof import('../../aielia/src/writer/write-permissions.js')
  rules: typeof import('../../aielia/src/writer/article-rules.js')
}

function aieliaSide(a: AieliaModules, memory: InMemoryAdapter = new InMemoryAdapter()): Side {
  const clk = clock()
  const store = a.store.createMemoryAdapterArticleStore(memory)
  let n = 0
  const ids: string[] = []
  // no model is called: every step below is a structural one (`analyze: false`)
  const raw = new a.service.ArticleService({ store, llm: {} as never, now: clk.at, newId: () => `a-${++n}` })
  const svc = a.service.serializeByArticle(raw)
  const perm = a.permissions.createWritePermissionFeatures(store)
  const extra = a.permissions.createWriteExtraFeatures(store)
  return {
    memory,
    ids,
    tick: clk.tick,
    async create(title, text) {
      const id = await svc.create(title, text)
      ids.push(id)
      return id
    },
    async update(id, text) {
      await svc.updateText(id, text, { analyze: false })
    },
    async propose(id, input) {
      const b = await svc.get(id)
      const r = a.suggestions.proposeSuggestion(b.meta, b.markdown, { ...input, now: clk.at() })
      if (!r.ok) return { ok: false, reason: r.reason }
      await store.save(id, { ...b, meta: r.meta })
      return { ok: true }
    },
    async accept(id, sid, edited) {
      const r = await svc.acceptSuggestionAndUpdate(id, sid, edited, { analyze: false })
      return r.ok ? { ok: true } : { ok: false, reason: r.reason }
    },
    async reject(id, sid) {
      const r = await svc.rejectSuggestionById(id, sid)
      return r.ok ? { ok: true } : { ok: false, reason: r.reason }
    },
    async editSuggestion(id, sid, replacement) {
      const r = await svc.editSuggestion(id, sid, replacement)
      return r.ok ? { ok: true } : { ok: false, reason: r.reason }
    },
    async addComment(id, range, text) {
      const r = await svc.addComment(id, range, text)
      return r.ok ? { ok: true } : { ok: false, reason: r.reason }
    },
    async setCommentState(id, cid, state) {
      try {
        await svc.setCommentState(id, cid, state)
        return { ok: true }
      } catch (e) {
        return failure(e)
      }
    },
    async saveVersion(id, label) {
      await svc.saveVersion(id, label)
    },
    async publish(id, label) {
      await svc.publish(id, label)
    },
    async history(id) {
      return svc.history(id)
    },
    async getVersion(id, index) {
      try {
        return await svc.getVersion(id, index)
      } catch (e) {
        return failure(e)
      }
    },
    async renameVersion(id, index, label) {
      const r = await svc.renameVersion(id, index, label)
      return r.ok ? { ok: true } : { ok: false, reason: r.reason }
    },
    async stageRestore(id, index) {
      try {
        return await svc.stageRestore(id, index)
      } catch (e) {
        return failure(e)
      }
    },
    async restore(id, index, fingerprint) {
      try {
        return { ok: true, markdown: (await svc.restore(id, index, fingerprint)).markdown }
      } catch (e) {
        return failure(e)
      }
    },
    async setFeature(id, value) {
      const r = await (PERMISSION_IDS.includes(id) ? perm : extra).set(id, value)
      return r.ok ? { ok: true, value: r.state.value, source: r.state.source } : r
    },
    async permissions() {
      return a.permissions.loadPermissions(store)
    },
    dump: () => dumpOf(memory, ids),
  }
}

// the generated project's side --------------------------------------------------------------------------------------------------------
type GeneratedModule = { createTexts: (ports: { memory: MemoryAdapter; now?: () => string; newId?: () => string }) => any; loadText: (folder: Record<string, string>) => { ok: boolean; reason?: string; bundle?: any }; serializeText: (bundle: any) => Record<string, string> }

function generatedSide(g: GeneratedModule, memory: InMemoryAdapter = new InMemoryAdapter()): Side {
  const clk = clock()
  let n = 0
  const ids: string[] = []
  const svc = g.createTexts({ memory, now: clk.at, newId: () => `a-${++n}` })
  const rows = (r: { ok: boolean; reason?: string }): Outcome => (r.ok ? { ok: true } : { ok: false, reason: r.reason })
  const group = (id: string): string => (PERMISSION_IDS.includes(id) ? 'writer:permissions' : 'writer:features')
  return {
    memory,
    ids,
    tick: clk.tick,
    async create(title, text) {
      const id = await svc.create(title, text)
      ids.push(id)
      return id
    },
    async update(id, text) {
      await svc.updateText(id, text)
    },
    async propose(id, input) {
      return rows(await svc.propose(id, input))
    },
    async accept(id, sid, edited) {
      return rows(await svc.accept(id, sid, edited))
    },
    async reject(id, sid) {
      return rows(await svc.reject(id, sid))
    },
    async editSuggestion(id, sid, replacement) {
      return rows(await svc.editSuggestion(id, sid, replacement))
    },
    async addComment(id, range, text) {
      return rows(await svc.addComment(id, range, text))
    },
    async setCommentState(id, cid, state) {
      try {
        await svc.setCommentState(id, cid, state)
        return { ok: true }
      } catch (e) {
        return failure(e)
      }
    },
    async saveVersion(id, label) {
      await svc.saveVersion(id, label)
    },
    async publish(id, label) {
      await svc.publish(id, label)
    },
    async history(id) {
      return svc.history(id)
    },
    async getVersion(id, index) {
      try {
        return await svc.getVersion(id, index)
      } catch (e) {
        return failure(e)
      }
    },
    async renameVersion(id, index, label) {
      return rows(await svc.renameVersion(id, index, label))
    },
    async stageRestore(id, index) {
      try {
        return await svc.stageRestore(id, index)
      } catch (e) {
        return failure(e)
      }
    },
    async restore(id, index, fingerprint) {
      try {
        return { ok: true, markdown: (await svc.restore(id, index, fingerprint)).markdown }
      } catch (e) {
        return failure(e)
      }
    },
    async setFeature(id, value) {
      const r = await svc.features[group(id)].set(id, value)
      return r.ok ? { ok: true, value: r.state.value, source: r.state.source } : r
    },
    async permissions() {
      return svc.permissions('writer:permissions')
    },
    dump: () => dumpOf(memory, ids),
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Running one scenario on both sides
// ---------------------------------------------------------------------------------------------------------------------------------
type Trace = [string, unknown][]

/** Runs `scenario` on a side and returns what happened: each step's label with what it returned, and a dump of the store after it. */
async function trace(side: Side, scenario: (s: Side, step: (label: string, value?: unknown) => Promise<void>) => Promise<void>): Promise<Trace> {
  const out: Trace = []
  await scenario(side, async (label, value) => {
    out.push([label, value])
    out.push([`${label} (store)`, await side.dump()])
    side.tick()
  })
  return out
}

/** The metadata of the first article as it was stored after the step with this label. */
const metaAfter = (trail: Trace, label: string): any => {
  const store = trail.find(([l]) => l === `${label} (store)`)![1] as Record<string, string>
  return JSON.parse((JSON.parse(store['writer:article:a-1']!) as Record<string, string>)['article.meta.json']!)
}

let aielia: AieliaModules
let generated: GeneratedModule
let projectDir: string

beforeAll(async () => {
  if (problem) return
  aielia = {
    service: await import('../../aielia/src/writer/article-service.js'),
    store: await import('../../aielia/src/writer/article-memory-store.js'),
    folder: await import('../../aielia/src/writer/article-folder.js'),
    suggestions: await import('../../aielia/src/writer/article-suggestions.js'),
    permissions: await import('../../aielia/src/writer/write-permissions.js'),
    rules: await import('../../aielia/src/writer/article-rules.js'),
  }
  projectDir = join(await mkdtemp(join(tmpdir(), 'bah-write-proof-')), 'project')
  const { files } = await generateFromFile(DESIGN)
  await writeProject(files, projectDir)
  await linkWorkspaceLibraries(projectDir)
  generated = (await import(/* @vite-ignore */ join(projectDir, 'src/texts.ts'))) as GeneratedModule
})

afterAll(async () => {
  if (projectDir) await rm(dirname(projectDir), { recursive: true, force: true })
})

/** Both sides, same scenario, same trace. The scenario's own expectations (that it did something) are checked on the generated side too. */
async function same(scenario: (s: Side, step: (label: string, value?: unknown) => Promise<void>) => Promise<void>): Promise<Trace> {
  const a = await trace(aieliaSide(aielia), scenario)
  const g = await trace(generatedSide(generated), scenario)
  expect(g.map(([label]) => label)).toEqual(a.map(([label]) => label))
  for (let i = 0; i < a.length; i++) expect(g[i], a[i]![0]).toEqual(a[i])
  return a
}

// ---------------------------------------------------------------------------------------------------------------------------------

describe('the design and the generated project', () => {
  it('the design is valid, and exports refuse it', async () => {
    const design = JSON.parse(readFileSync(DESIGN, 'utf8'))
    expect(validateDesign(design, loadCatalogue()).ok).toBe(true)
    const exported = validateDesign(design, loadCatalogue(), { exportTo: ['langgraph'] })
    expect(exported.ok).toBe(false)
    expect(JSON.stringify(exported)).toContain('texts')
  })

  it('refuses what a store of texts cannot be: a restore that is on by default, a feature kept twice, a rule that drops the kept kind', () => {
    const base = (): any => JSON.parse(readFileSync(DESIGN, 'utf8'))
    const refusal = (d: unknown): string => {
      try {
        generateProject(d, { cases: [] })
      } catch (e) {
        return e instanceof GeneratorError ? e.issues.map((i) => `${i.path}: ${i.message}`).join('\n') : String(e)
      }
      return ''
    }
    const on = base()
    on.features.find((f: any) => f.id === 'restoreNeedsApproval').default = true
    expect(refusal(on)).toContain('texts.snapshots.restore_feature: "restoreNeedsApproval" is on by default')
    const twice = base()
    twice.texts.feature_keys['writer:features'].features.push('captureChat')
    expect(refusal(twice)).toContain('"captureChat" is already kept under "writer:permissions"')
    const forever = base()
    forever.texts.snapshots.retention.push({ kind: 'published', max: 3 })
    expect(refusal(forever)).toContain('that kind is kept for ever')
    const volatile = base()
    volatile.records.articles.persist = false
    expect(refusal(volatile)).toContain('texts must survive a restart')
  })

  it.skipIf(problem)('typechecks, builds and passes its own tests', async () => {
    const dir = join(await mkdtemp(join(tmpdir(), 'bah-write-proof-own-')), 'project')
    try {
      await writeProject((await generateFromFile(DESIGN)).files, dir)
      await linkWorkspaceLibraries(dir)
      expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
      expect(await tsc(dir, ['-p', 'tsconfig.build.json'])).toEqual({ code: 0, out: '' })
      const ran = await vitest(dir)
      expect(ran.code, ran.out).toBe(0)
      expect(ran.out).toContain('texts.test.ts  (8 tests)')
    } finally {
      await rm(dirname(dir), { recursive: true, force: true })
    }
  })
})

describe.skipIf(problem)('the same operations, the same stored bytes', () => {
  it('articles: create, edit, headings become sections that keep their ids, the title follows the first heading', async () => {
    const t1 = '# Latency\n\nThe p99 was 18 ms. The p50 was 4 ms.\n\n## Notes\n\nSecond section here.\n'
    const trail = await same(async (s, step) => {
      const a = await s.create('Latency post', t1)
      await step('create with headings', a)
      const b = await s.create('Plain', 'Just words, no heading.')
      await step('create without a heading', b)
      await s.update(a, t1.replace('# Latency', '# Latency numbers'))
      await step('heading renamed: same section id')
      await s.update(a, `${t1.replace('# Latency', '# Latency numbers')}\n## Extra\n\nMore.\n`)
      await step('section added')
      await s.update(a, '# Latency numbers\n\nThe p99 was 18 ms.\n\n```\n# not a heading\n```\n')
      await step('fence is not a heading, section removed')
      await s.update(b, '# Now a heading\n\nBody')
      await step('lead section replaced by a heading')
      await s.update(b, '')
      await step('empty text')
    })
    // it did something
    const index = (trail.find(([l]) => l === 'create with headings (store)')![1] as Record<string, string>)['writer:index']!
    expect(JSON.parse(index)).toEqual([{ id: 'a-1', title: 'Latency', name: 'Latency post' }])
  })

  it('suggestions: propose, accept, edited accept, reject, edit, overlap goes stale, the rest shift, refusals, and what an accept closes', async () => {
    const text = 'The quick brown fox jumps over the lazy dog. Another sentence here. Third one.\n\necho echo echo'
    const trail = await same(async (s, step) => {
      const id = await s.create('Fox', text)
      await step('create')
      await step('propose 1', await s.propose(id, { quote: 'quick brown fox', replacement: 'fast fox', reason: 'r1', by: 'assistant', model: 'm1' }))
      await step('propose 2 overlaps', await s.propose(id, { quote: 'brown fox jumps', replacement: 'fox leaps', reason: 'r2', by: 'assistant', model: 'm1' }))
      await step('propose 3', await s.propose(id, { quote: 'Another sentence here.', replacement: 'Next.', reason: 'tighten', by: 'writer' }))
      await step('propose 4 from the second echo', await s.propose(id, { quote: 'echo', replacement: 'ping', reason: 'r4', by: 'assistant', from: text.indexOf('echo') + 1 }))
      await step('propose with no quote', await s.propose(id, { quote: '', replacement: 'x', reason: 'r', by: 'writer' }))
      await step('propose a quote that is not there', await s.propose(id, { quote: 'not in the text', replacement: 'x', reason: 'r', by: 'writer' }))
      await step('comment on the third sentence', await s.addComment(id, { start: text.indexOf('Third one.') + 2, end: text.indexOf('Third one.') + 2 }, 'cut it'))
      await step('propose 5 for that comment', await s.propose(id, { quote: 'Third one.', replacement: 'Third.', reason: 'r5', by: 'assistant', model: 'm1', commentIds: ['wc1@a-1'] }))
      // a section the resolver flagged, written straight into the stored file (the same bytes on both sides)
      const key = 'writer:article:a-1'
      const folder = (await s.memory.get(key)) as Record<string, string>
      const meta = JSON.parse(folder['article.meta.json']!)
      meta.sections[0].review = { state: 'needs_review', reason: 'figure changed', setBy: 'resolver', at: '2026-01-01T00:00:00.000Z' }
      await s.memory.set(key, { ...folder, 'article.meta.json': JSON.stringify(meta, null, 2) })
      await step('a section is flagged')
      await step('propose 6 for that section', await s.propose(id, { quote: 'lazy dog', replacement: 'sleepy dog', reason: 'r6', by: 'assistant', sectionIds: ['s1'] }))
      await step('accept 1', await s.accept(id, 'sg1'))
      await step('accept 3 with the person\'s own words', await s.accept(id, 'sg3', 'Different words.'))
      await step('reject 4', await s.reject(id, 'sg4'))
      await step('accept 4 (rejected)', await s.accept(id, 'sg4'))
      await step('accept an unknown one', await s.accept(id, 'zz'))
      await step('reject an unknown one', await s.reject(id, 'zz'))
      await step('edit 5', await s.editSuggestion(id, 'sg5', 'Final one.'))
      await step('accept 5 closes its comment', await s.accept(id, 'sg5'))
      await step('edit 5 (accepted)', await s.editSuggestion(id, 'sg5', 'again'))
      await step('accept 6 clears the section', await s.accept(id, 'sg6'))
      await step('propose 7', await s.propose(id, { quote: 'echo', replacement: 'pong', reason: 'r7', by: 'writer' }))
      await s.update(id, 'nothing of it is left')
      await step('text replaced: 7 is stale')
      await step('accept 7 (stale)', await s.accept(id, 'sg7'))
      await step('history', await s.history(id))
    })
    const stored = metaAfter(trail, 'accept 7 (stale)') as { suggestions: { state: string }[]; comments: { state: string; suggestionId?: string }[]; sections: { review: { state: string } }[] }
    expect(stored.suggestions.map((x) => x.state)).toEqual(['accepted', 'stale', 'edited_accepted', 'rejected', 'accepted', 'accepted', 'stale'])
    expect(stored.comments[0]).toMatchObject({ state: 'addressed', suggestionId: 'sg5' })
    expect(stored.sections[0]!.review.state).toBe('clean')
  })

  it('anchors: a comment is found again, moves with the text, is marked outdated when its words are gone and cleared when they are back', async () => {
    const text = 'Alpha beta. Gamma delta. Alpha beta. Omega.'
    const trail = await same(async (s, step) => {
      const id = await s.create('Greek', text)
      await step('create')
      await step('comment on the first sentence', await s.addComment(id, { start: 3, end: 3 }, '  first  '))
      await step('comment on the second equal sentence', await s.addComment(id, { start: 27, end: 27 }, 'second'))
      await step('comment on a selection', await s.addComment(id, { start: 12, end: 17 }, 'selected'))
      await step('comment with white space only', await s.addComment(id, { start: 3, end: 3 }, '   '))
      await step('comment on white space', await s.addComment(id, { start: 11, end: 12 }, 'nothing'))
      await s.update(id, `New. ${text}`)
      await step('words move')
      await s.update(id, 'New. Alpha beta. Alpha beta. Omega.')
      await step('one passage and the selection are gone')
      await s.update(id, `New. Alpha beta. Gamma delta. Alpha beta. Omega.`)
      await step('the words are back')
      await s.update(id, 'Alpha  beta.\nOmega.')
      await step('white space differs: the exact rule does not find it')
      await step('state addressed', await s.setCommentState(id, 'wc1@a-1', 'addressed'))
      await step('state dismissed', await s.setCommentState(id, 'wc2@a-1', 'dismissed'))
      await step('state of an unknown comment', await s.setCommentState(id, 'wc9@a-1', 'open'))
    })
    const meta = metaAfter(trail, 'the words are back') as { comments: { outdated?: boolean; span?: { start: number } }[] }
    expect(meta.comments.length).toBe(3)
    expect(meta.comments.every((c) => !c.outdated)).toBe(true)
    expect((metaAfter(trail, 'one passage and the selection are gone') as typeof meta).comments.filter((c) => c.outdated).length).toBe(1)
  })

  it('versions: save, default label, large-change checkpoint, publish, history, get, rename, restore keeps the comments', async () => {
    const six = 'l1\nl2\nl3\nl4\nl5\nl6'
    const trail = await same(async (s, step) => {
      const id = await s.create('V', six)
      await s.addComment(id, { start: 1, end: 1 }, 'stays')
      await step('create and comment')
      await s.saveVersion(id, 'first')
      await step('save with a label')
      await s.saveVersion(id, '  ')
      await step('save with a blank label')
      await s.saveVersion(id)
      await step('save without a label')
      await s.update(id, 'x1\nx2\nx3\nx4\nx5\nx6')
      await step('a large change keeps the text as it was')
      await s.publish(id, 'v1')
      await step('publish with a label')
      await s.publish(id)
      await step('publish without')
      await step('history', await s.history(id))
      await step('get 0', await s.getVersion(id, 0))
      await step('get the last', await s.getVersion(id, 5))
      await step('get 99', await s.getVersion(id, 99))
      await step('rename 0', await s.renameVersion(id, 0, 'renamed'))
      await step('rename a published one', await s.renameVersion(id, 5, 'no'))
      await step('rename an unknown one', await s.renameVersion(id, 99, 'no'))
      await step('rename to nothing', await s.renameVersion(id, 1, ''))
      await s.update(id, 'changed once more')
      await step('restore 0', await s.restore(id, 0))
      await step('restore an unknown one', await s.restore(id, 99))
      await step('history after the restore', await s.history(id))
    })
    const meta = metaAfter(trail, 'history after the restore') as { status: string; comments: unknown[] }
    expect(meta.status).toBe('drafting')
    expect(meta.comments.length).toBe(1)
  })

  it('retention: the oldest versions of a kind with a limit go, a published one never does', async () => {
    const trail = await same(async (s, step) => {
      const id = await s.create('R', 'text')
      await s.publish(id, 'kept')
      for (let i = 0; i < 24; i++) {
        await s.saveVersion(id, `n${i}`)
        s.tick()
      }
      for (let i = 0; i < 33; i++) {
        await s.saveVersion(id, 'Autosaved')
        s.tick()
      }
      await step('57 saved versions')
      await step('history', await s.history(id))
    })
    const rows = trail[trail.length - 2]![1] as { kind: string; label?: string }[]
    expect(rows.filter((r) => r.label === 'Autosaved').length).toBe(30)
    expect(rows.filter((r) => r.kind === 'checkpoint' && r.label !== 'Autosaved').length).toBe(20)
    expect(rows.some((r) => r.kind === 'published')).toBe(true)
  })

  it('restore behind the feature that is off by default: it applies at once; once on it waits for an approval bound to the version and the text it replaces', async () => {
    const trail = await same(async (s, step) => {
      const id = await s.create('Approve', 'one')
      await s.update(id, 'two')
      await s.saveVersion(id, 'two')
      await s.update(id, 'three')
      await step('set up')
      await step('restore with the feature off', await s.restore(id, 0))
      await step('turn it on', await s.setFeature('restoreNeedsApproval', true))
      await step('restore without approval', await s.restore(id, 0))
      const staged = (await s.stageRestore(id, 0)) as { fingerprint: string }
      await step('stage', staged)
      await step('stage an unknown version', await s.stageRestore(id, 9))
      await step('restore with a wrong fingerprint', await s.restore(id, 0, 'nope'))
      await s.update(id, 'changed after staging')
      await step('the text changed after staging', await s.restore(id, 0, staged.fingerprint))
      const again = (await s.stageRestore(id, 0)) as { fingerprint: string }
      await step('restore with the new approval', await s.restore(id, 0, again.fingerprint))
      await step('turn it off', await s.setFeature('restoreNeedsApproval', false))
      await step('restore with the feature off again', await s.restore(id, 0))
    })
    const approved = trail.find(([l]) => l === 'restore with the new approval')![1] as { ok: boolean }
    expect(approved.ok).toBe(true)
    expect((trail.find(([l]) => l === 'restore without approval')![1] as { ok: boolean }).ok).toBe(false)
  })

  it('permissions: defaults, a choice, a field missing from the record, a budget at 0 left out', async () => {
    const trail = await same(async (s, step) => {
      await step('defaults', await s.permissions())
      await step('captureChat off', await s.setFeature('captureChat', false))
      await step('autoCheck on', await s.setFeature('autoCheck', true))
      await step('recheck off', await s.setFeature('recheckBeforePublish', false))
      await step('spend cap 5', await s.setFeature('spendCapUsd', 5))
      await step('spend cap typed', await s.setFeature('spendCapUsd', '7.5'))
      await step('spend cap not a number', await s.setFeature('spendCapUsd', 'abc'))
      await step('spend cap negative', await s.setFeature('spendCapUsd', -1))
      await step('captureChat typed', await s.setFeature('captureChat', 'maybe'))
      await step('after all', await s.permissions())
      await s.memory.set('writer:setting:writer:permissions', { captureChat: false, autoCheck: true })
      await step('a record without recheckBeforePublish', await s.permissions())
      await s.memory.set('writer:setting:writer:permissions', { captureChat: 'yes' })
      await step('a record with nothing usable', await s.permissions())
    })
    expect(trail.find(([l]) => l === 'a record without recheckBeforePublish')![1]).toEqual({ captureChat: false, autoCheck: true, recheckBeforePublish: true })
  })

  it('the queue: calls on one article run one after another, so none is lost; a call on another article and a read do not wait', async () => {
    const text = 'Alpha beta. Gamma delta. Omega.'
    async function run(build: (m: InMemoryAdapter) => Side): Promise<Trace> {
      const memory = gated()
      const s = build(memory)
      const a = await s.create('A', text)
      const b = await s.create('B', text)
      const out: Trace = []
      // three calls on A at once, one of them held inside the store
      memory.hold = (key) => key === `writer:article:${a}` && !memory.released
      const first = s.addComment(a, { start: 1, end: 1 }, 'one')
      await tick()
      const second = s.addComment(a, { start: 14, end: 14 }, 'two')
      const third = s.saveVersion(a, 'v')
      await tick()
      const readsBefore = memory.reads(`writer:article:${a}`)
      // another article is not held up, and a read of A does not wait either
      await s.addComment(b, { start: 1, end: 1 }, 'other')
      out.push(['B done while A is held', true])
      out.push(['read of A while held', JSON.stringify(await s.history(a))])
      out.push(['A has not started its next call', memory.reads(`writer:article:${a}`) === readsBefore + 1])
      memory.release()
      out.push(['results', JSON.stringify(await Promise.all([first, second, third]))])
      out.push(['store', await s.dump()])
      return out
    }
    const a = await run((m) => aieliaSide(aielia, m))
    const g = await run((m) => generatedSide(generated, m))
    expect(g).toEqual(a)
    expect(a.find(([l]) => l === 'A has not started its next call')![1]).toBe(true)
    const store = a.find(([l]) => l === 'store')![1] as Record<string, string>
    const meta = JSON.parse((JSON.parse(store['writer:article:a-1']!) as Record<string, string>)['article.meta.json']!) as { comments: { text: string }[] }
    expect(meta.comments.map((c) => c.text)).toEqual(['one', 'two'])
  })
})

/** A memory whose writes of one key can be held until released, and that counts the reads of a key. */
function gated(): InMemoryAdapter & { hold: (key: string) => boolean; released: boolean; release: () => void; reads: (key: string) => number } {
  const memory = new InMemoryAdapter() as InMemoryAdapter & { hold: (key: string) => boolean; released: boolean; release: () => void; reads: (key: string) => number }
  const counts = new Map<string, number>()
  let open!: () => void
  const gate = new Promise<void>((r) => (open = r))
  memory.hold = () => false
  memory.released = false
  memory.release = () => {
    memory.released = true
    open()
  }
  memory.reads = (key) => counts.get(key) ?? 0
  const get = memory.get.bind(memory)
  const set = memory.set.bind(memory)
  memory.get = async (key) => {
    counts.set(key, (counts.get(key) ?? 0) + 1)
    return get(key)
  }
  memory.set = async (key, value, mode) => {
    if (memory.hold(key)) await gate
    return set(key, value, mode)
  }
  return memory
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 5))

describe.skipIf(problem)('the pinned fixtures of stored-formats.test.ts are the oracle', () => {
  it('a folder read and saved again comes out as the same bytes in both: the meta file, the two version files, the text', async () => {
    const seed = async (memory: InMemoryAdapter): Promise<void> => {
      await memory.set('writer:article:a-1a2b3c4d', fixtureFolder())
      await memory.set('writer:index', [{ id: 'a-1a2b3c4d', title: 'Latency', name: 'Latency post' }])
    }
    const am = new InMemoryAdapter()
    await seed(am)
    const a = aieliaSide(aielia, am)
    a.ids.push('a-1a2b3c4d')
    await a.setCommentState('a-1a2b3c4d', 'wc1@a-1a2b3c4d', 'open')
    const gm = new InMemoryAdapter()
    await seed(gm)
    const g = generatedSide(generated, gm)
    g.ids.push('a-1a2b3c4d')
    await g.setCommentState('a-1a2b3c4d', 'wc1@a-1a2b3c4d', 'open')
    for (const side of [a, g]) {
      const folder = (await side.memory.get('writer:article:a-1a2b3c4d')) as Record<string, string>
      expect(folder['article.meta.json']).toBe(META_TEXT)
      expect(folder['article.md']).toBe(MD)
      expect(folder['versions/0001.json']).toBe(SNAPSHOT_TEXT('published'))
      expect(folder['versions/0002.json']).toBe(SNAPSHOT_TEXT('checkpoint'))
    }
    // the source passage is kept in its own file on both sides, out of the metadata
    for (const side of [a, g]) expect(((await side.memory.get('writer:article:a-1a2b3c4d')) as Record<string, string>)['sources/src1.txt']).toBe('a passage')
  })

  it('fields the format does not know are dropped when read, ideas is filled in, and a re-save is the oracle again', async () => {
    for (const build of [(m: InMemoryAdapter) => aieliaSide(aielia, m), (m: InMemoryAdapter) => generatedSide(generated, m)]) {
      const memory = new InMemoryAdapter()
      const extra = withMeta((m) => {
        m.futureField = 1
        delete m.ideas
      })
      await memory.set('writer:article:a-1a2b3c4d', { ...fixtureFolder(), 'article.meta.json': extra })
      const s = build(memory)
      s.ids.push('a-1a2b3c4d')
      await s.setCommentState('a-1a2b3c4d', 'wc1@a-1a2b3c4d', 'open')
      expect(((await memory.get('writer:article:a-1a2b3c4d')) as Record<string, string>)['article.meta.json']).toBe(META_TEXT)
    }
  })

  it('refuses a damaged or newer file with the same reason (the same place for a damaged one)', () => {
    const reasonsOf = (load: (folder: Record<string, string>) => { ok: boolean; reason?: string }): string[] => {
      const f = fixtureFolder()
      const noMeta = { ...f }
      delete noMeta['article.meta.json']
      const noText = { ...f } as Record<string, string | undefined>
      delete noText['article.md']
      const snap = JSON.parse(SNAPSHOT_TEXT('published'))
      snap.meta.formatVersion = 2
      const none = { ...f }
      // a meta without id (Aielia's check says "Required" where this one says "Expected text": only the place is compared)
      const damaged = load({ ...f, 'article.meta.json': withMeta((m) => void delete m.id) })
      return [
        load(noText as Record<string, string>).reason!,
        load(noMeta).reason!,
        load({ ...f, 'article.meta.json': '{' }).reason!,
        load({ ...f, 'article.meta.json': withMeta((m) => void (m.formatVersion = 2)) }).reason!,
        load({ ...f, 'versions/0001.json': JSON.stringify(snap) }).reason!,
        load({ ...f, 'versions/0001.json': '{"kind":"nope"}' }).reason!,
        load({ ...f, 'versions/0001.json': 'x' }).reason!,
        load({ ...none, 'article.meta.json': JSON.stringify({ id: 'a' }) }).reason!,
        load({ ...none, 'article.meta.json': '[]' }).reason!,
        (damaged.reason ?? '').split(':')[0]!,
      ]
    }
    const a = reasonsOf((f) => aielia.folder.loadArticleFolder(f) as { ok: boolean; reason?: string })
    const g = reasonsOf((f) => generated.loadText(f))
    expect(g).toEqual(a)
    expect(a[3]).toBe('The metadata file is format version 2, newer than this app understands (1). Update the app to open it.')
    expect(a[9]).toBe('The metadata file is damaged at id')
  })
})

// A damaged record, through both stores: the metadata of the pinned fixture with one thing wrong, and the reason each refuses it with.
describe.skipIf(problem)('a damaged record is refused when a text is read, with the same reason on both sides (texts.schema, parts.record_fields)', () => {
  const at = (m: Record<string, unknown>, list: string, i = 0): Record<string, unknown> => (m[list] as Record<string, unknown>[])[i]!
  const table: [string, (m: Record<string, unknown>) => void][] = [
    ['claim: kind not one of the words', (m) => void (at(m, 'claims').kind = 'rumour')],
    ['claim: kind is a number', (m) => void (at(m, 'claims').kind = 3)],
    ['claim: confirmed is text', (m) => void (at(m, 'claims').confirmed = 'yes')],
    ['claim: position is a fraction', (m) => void (at(m, 'claims').position = 1.5)],
    ['claim: quote missing', (m) => void delete at(m, 'claims').quote],
    ['claim: quote is null', (m) => void (at(m, 'claims').quote = null)],
    ['claim: sourceStatus bad', (m) => void (at(m, 'claims').sourceStatus = 'fine')],
    ['claim: check is a list', (m) => void (at(m, 'claims').check = [])],
    ['claim: check lacks its reason', (m) => void delete (at(m, 'claims').check as Record<string, unknown>).reason],
    ['claim: a fingerprint that is a number', (m) => void ((at(m, 'claims').check as { sourceFingerprints: Record<string, unknown> }).sourceFingerprints.src1 = 7)],
    ['claim: lookup outcome bad', (m) => void (at(m, 'claims').lookup = { at: 'x', claimText: 'y', outcome: 'maybe', tried: [] })],
    ['claim: lookup tried holds a number', (m) => void (at(m, 'claims').lookup = { at: 'x', claimText: 'y', outcome: 'no_results', tried: ['a', 1] })],
    ['claim: needsRecheck is text', (m) => void (at(m, 'claims').needsRecheck = 'true')],
    ['source: kind bad', (m) => void (at(m, 'sources').kind = 'blog')],
    ['source: trust missing', (m) => void delete at(m, 'sources', 1).trust],
    ['source: freshness bad', (m) => void (at(m, 'sources').freshness = 'old')],
    ['source: address is a number', (m) => void (at(m, 'sources').address = 5)],
    ['source: lines from 0', (m) => void (at(m, 'sources').lines = { from: 0, to: 3 })],
    ['source: lines to is a fraction', (m) => void (at(m, 'sources').lines = { from: 1, to: 2.5 })],
    ['source: lines lacks to', (m) => void (at(m, 'sources').lines = { from: 1 })],
    ['link: origin bad', (m) => void (m.links = [{ id: 'l1', from: { type: 'claim', id: 'c1' }, to: { type: 'source', id: 'src1' }, kind: 'supported_by', origin: 'guess', at: AT0 }])],
    ['link: end type bad', (m) => void (m.links = [{ id: 'l1', from: { type: 'page', id: 'c1' }, to: { type: 'source', id: 'src1' }, kind: 'supported_by', origin: 'drawn', at: AT0 }])],
    ['link: to missing', (m) => void (m.links = [{ id: 'l1', from: { type: 'claim', id: 'c1' }, kind: 'supported_by', origin: 'drawn', at: AT0 }])],
    ['link: confidence above 1', (m) => void (m.links = [{ id: 'l1', from: { type: 'claim', id: 'c1' }, to: { type: 'source', id: 'src1' }, kind: 'supported_by', origin: 'drawn', confidence: 1.5, at: AT0 }])],
    ['link: confidence below 0', (m) => void (m.links = [{ id: 'l1', from: { type: 'claim', id: 'c1' }, to: { type: 'source', id: 'src1' }, kind: 'supported_by', origin: 'drawn', confidence: -0.1, at: AT0 }])],
    ['link: kind is a number', (m) => void (m.links = [{ id: 'l1', from: { type: 'claim', id: 'c1' }, to: { type: 'source', id: 'src1' }, kind: 4, origin: 'drawn', at: AT0 }])],
    ['idea: state bad', (m) => void (m.ideas = [{ id: 'i1', text: 't', origin: 'writer', state: 'done', createdAt: AT0 }])],
    ['idea: origin bad', (m) => void (m.ideas = [{ id: 'i1', text: 't', origin: 'robot', state: 'open', createdAt: AT0 }])],
    ['idea: text missing', (m) => void (m.ideas = [{ id: 'i1', origin: 'writer', state: 'open', createdAt: AT0 }])],
    ['idea: second idea damaged (the index is in the place)', (m) => void (m.ideas = [{ id: 'i1', text: 't', origin: 'writer', state: 'open', createdAt: AT0 }, { id: 'i2', text: 7, origin: 'writer', state: 'open', createdAt: AT0 }])],
    ['ideas: not a list', (m) => void (m.ideas = 'none')],
    ['brief: not an object', (m) => void (m.brief = 'for experts')],
    ['brief: audience is a number', (m) => void (m.brief = { audience: 3 })],
    ['brief: notes is a list', (m) => void (m.brief = { notes: ['a'] })],
    ['style: name missing', (m) => void (m.style = { id: 'st1' })],
    ['style: voice is a number', (m) => void (m.style = { id: 'st1', name: 'House', voice: 3 })],
    ['style: terms is text', (m) => void (m.style = { id: 'st1', name: 'House', terms: 'use' })],
    ['style: a term without its word', (m) => void (m.style = { id: 'st1', name: 'House', terms: [{ instead: 'x' }] })],
    ['style: a term instead is a number', (m) => void (m.style = { id: 'st1', name: 'House', terms: [{ use: 'a', instead: 9 }] })],
    ['section: level above 6', (m) => void (at(m, 'sections').level = 7)],
    ['section: review state bad', (m) => void ((at(m, 'sections').review as Record<string, unknown>).state = 'unknown')],
    ['section: span end is text', (m) => void ((at(m, 'sections').span as Record<string, unknown>).end = '40')],
    ['comment: state bad', (m) => void (at(m, 'comments').state = 'closed')],
    ['comment: conflictsWith is text', (m) => void (at(m, 'comments').conflictsWith = 'wc2')],
    ['comment: anchor type bad', (m) => void (at(m, 'comments').anchor = { type: 'source', id: 's' })],
    ['correction: kind is not say_so', (m) => void (at(m, 'corrections').kind = 'other')],
    ['correction: trust is not lower', (m) => void (at(m, 'corrections').trust = 'normal')],
    ['suggestion: proposedBy bad', (m) => void (at(m, 'suggestions').proposedBy = 'nobody')],
    ['suggestion: ideaIds holds a number', (m) => void (at(m, 'suggestions').ideaIds = [1])],
    ['suggestion: span quote missing', (m) => void delete (at(m, 'suggestions').span as Record<string, unknown>).quote],
    ['top: title is a number', (m) => void (m.title = 4)],
    ['top: id missing', (m) => void delete m.id],
    ['top: name is a list', (m) => void (m.name = [])],
    ['top: status bad', (m) => void (m.status = 'done')],
    ['top: claims is text', (m) => void (m.claims = 'none')],
    ['top: scratchpad is a number', (m) => void (m.scratchpad = 1)],
  ]
  const loads = (load: (folder: Record<string, string>) => { ok: boolean; reason?: string }, meta: string): { ok: boolean; reason?: string } => {
    const r = load({ ...fixtureFolder(), 'article.meta.json': meta })
    return r.ok ? { ok: true } : { ok: false, reason: r.reason }
  }
  const aLoad = (f: Record<string, string>) => aielia.folder.loadArticleFolder(f) as { ok: boolean; reason?: string }
  const gLoad = (f: Record<string, string>) => generated.loadText(f)

  it.each(table)('%s', (_name, change) => {
    const meta = withMeta(change)
    const a = loads(aLoad, meta)
    expect(a.ok).toBe(false)
    expect(a.reason).toMatch(/^The metadata file is damaged at /)
    expect(loads(gLoad, meta)).toEqual(a)
  })

  it('the same damage in a saved version is refused with the file named, with the same words', () => {
    const snap = JSON.parse(SNAPSHOT_TEXT('published'))
    snap.meta.claims[0].kind = 'rumour'
    const files = { ...fixtureFolder(), 'versions/0001.json': JSON.stringify(snap) }
    const a = aLoad(files)
    expect(a.reason).toBe("versions/0001.json: The metadata file is damaged at claims.0.kind: Invalid enum value. Expected 'factual' | 'opinion' | 'framing', received 'rumour'.")
    expect(gLoad(files)).toEqual(a)
  })

  it('records that fit are read the same: brief, style with its defaults, links, ideas, an extra field left out', () => {
    const meta = withMeta((m) => {
      m.brief = { audience: 'engineers', extra: 1 }
      m.style = { id: 'st1', name: 'House' }
      m.links = [{ id: 'l1', from: { type: 'claim', id: 'c1' }, to: { type: 'source', id: 'src1' }, kind: 'supported_by', origin: 'confirmed', confidence: 0.5, at: AT0, stray: true }]
      m.ideas = [{ id: 'i1', text: 't', origin: 'assistant', model: 'm1', state: 'open', createdAt: AT0 }]
      at(m, 'claims').stray = 1
    })
    expect(loads(aLoad, meta)).toEqual({ ok: true })
    expect(loads(gLoad, meta)).toEqual({ ok: true })
  })

  it('and a text with such records is saved again as the same bytes: unknown fields gone, the style filled in with its defaults', async () => {
    const meta = withMeta((m) => {
      m.brief = { audience: 'engineers', extra: 1 }
      m.style = { id: 'st1', name: 'House' }
      m.links = [{ id: 'l1', from: { type: 'claim', id: 'c1' }, to: { type: 'source', id: 'src1' }, kind: 'supported_by', origin: 'confirmed', at: AT0, stray: true }]
      at(m, 'claims').stray = 1
    })
    const saved: string[] = []
    for (const build of [(m: InMemoryAdapter) => aieliaSide(aielia, m), (m: InMemoryAdapter) => generatedSide(generated, m)]) {
      const memory = new InMemoryAdapter()
      await memory.set('writer:article:a-1a2b3c4d', { ...fixtureFolder(), 'article.meta.json': meta })
      const s = build(memory)
      s.ids.push('a-1a2b3c4d')
      await s.setCommentState('a-1a2b3c4d', 'wc1@a-1a2b3c4d', 'open')
      saved.push(((await memory.get('writer:article:a-1a2b3c4d')) as Record<string, string>)['article.meta.json']!)
    }
    expect(saved[1]).toBe(saved[0])
    const out = JSON.parse(saved[0]!)
    expect(out.style).toEqual({ id: 'st1', name: 'House', voice: '', terms: [] })
    expect(out.brief).toEqual({ audience: 'engineers' })
    expect(out.claims[0].stray).toBeUndefined()
  })

  it('a damaged text is refused by the stores themselves, with the same words, and the store keeps it as it was', async () => {
    const meta = withMeta((m) => void (at(m, 'sources').trust = 'maybe'))
    const outcomes: unknown[] = []
    for (const build of [(m: InMemoryAdapter) => aieliaSide(aielia, m), (m: InMemoryAdapter) => generatedSide(generated, m)]) {
      const memory = new InMemoryAdapter()
      const folder = { ...fixtureFolder(), 'article.meta.json': meta }
      await memory.set('writer:article:a-1a2b3c4d', folder)
      const s = build(memory)
      s.ids.push('a-1a2b3c4d')
      outcomes.push(await s.setCommentState('a-1a2b3c4d', 'wc1@a-1a2b3c4d', 'open'))
      expect(await memory.get('writer:article:a-1a2b3c4d')).toEqual(folder)
    }
    // the store's own wrapper words differ ("Article a could not be read" / "The article a could not be read", the generated one is older than this proof
    // and unchanged here); what follows the colon is the reason of the stored format, and it is equal
    const after = (o: unknown): string => ((o as { reason: string }).reason.split(': ').slice(1).join(': '))
    expect(after(outcomes[1])).toBe(after(outcomes[0]))
    expect(JSON.stringify(outcomes[0])).toContain("damaged at sources.0.trust: Invalid enum value. Expected 'normal' | 'lower', received 'maybe'.")
  })
})

describe.skipIf(problem)('differences, pinned so that a change to either side shows', () => {
  it('a permissions record with one field wrong: Aielia reads the whole record as damaged (the defaults), the feature part reads the other fields', async () => {
    const record = { captureChat: false, autoCheck: 'yes' }
    const a = aieliaSide(aielia)
    const g = generatedSide(generated)
    await a.memory.set('writer:setting:writer:permissions', record)
    await g.memory.set('writer:setting:writer:permissions', record)
    expect(await a.permissions()).toEqual({ captureChat: true, autoCheck: false, recheckBeforePublish: true })
    expect(await g.permissions()).toEqual({ captureChat: false, autoCheck: false, recheckBeforePublish: true })
  })

  it('a spend cap: 0 is refused and any positive number is taken, above 1,000,000 too, the same words on both sides', async () => {
    const trail = await same(async (s, step) => {
      // Aielia reads a record that lacks a field as damaged (see the permissions difference above), so the record is whole first
      await s.setFeature('captureChat', true)
      await s.setFeature('autoCheck', false)
      await step('zero', await s.setFeature('spendCapUsd', 0))
      await step('tiny', await s.setFeature('spendCapUsd', 0.0001))
      await step('five million', await s.setFeature('spendCapUsd', 5_000_000))
      await step('typed zero', await s.setFeature('spendCapUsd', '0'))
      await step('permissions', await s.permissions())
    })
    expect(trail.find(([l]) => l === 'zero')![1]).toMatchObject({ ok: false })
    expect(trail.find(([l]) => l === 'five million')![1]).toMatchObject({ ok: true, value: 5_000_000 })
  })

  it('accepting a suggestion marks the ideas it carries as used, with the section that held its place, the same on both sides', async () => {
    const trail = await same(async (s, step) => {
      const id = await s.create('I', '# T\n\n## A\n\nOne two.\n\n## B\n\nThree four.\n')
      // the ideas are collected by the app (not by the store of texts): put two into the metadata of both stores
      const key = 'writer:article:' + id
      const folder = (await s.memory.get(key)) as Record<string, string>
      const meta = JSON.parse(folder['article.meta.json']!)
      meta.ideas = [1, 2].map((n) => ({ id: 'id' + n, text: 'idea ' + n, origin: 'writer', state: 'open', createdAt: AT0 }))
      await s.memory.set(key, { ...folder, 'article.meta.json': JSON.stringify(meta, null, 2) })
      s.tick()
      await step('propose', await s.propose(id, { quote: 'Three four.', replacement: 'Three four, five.', reason: 'writes in idea 1', by: 'assistant', model: 'm', ideaIds: ['id1', 'nope'] }))
      await step('stored', await s.dump())
      s.tick()
      await step('accept', await s.accept(id, 'sg1'))
      await step('stored after accept', await s.dump())
    })
    const dumped = trail.find(([l]) => l === 'stored after accept')![1] as Record<string, string>
    const folder = JSON.parse(dumped['writer:article:a-1']!) as Record<string, string>
    const after = JSON.parse(folder['article.meta.json']!)
    expect(after.ideas.map((i: { state: string; usedIn?: string }) => [i.state, i.usedIn])).toEqual([['used', after.sections.find((x: { heading: string }) => x.heading === 'B').id], ['open', undefined]])
  })

  it('an edit drops the claims whose sentence is gone (unless confirmed) with their links, moves the others, and drops proposed section links of a changed section, the same on both sides', async () => {
    const claim = (id: string, quote: string, confirmed: boolean): Record<string, unknown> => ({ id, sectionId: 's2', quote, position: 0, kind: 'factual', author: 'model', authorAt: AT0, confirmed, sourceStatus: 'none' })
    const link = (id: string, from: [string, string], to: [string, string], origin: string): Record<string, unknown> => ({ id, from: { type: from[0], id: from[1] }, to: { type: to[0], id: to[1] }, kind: 'about', origin, at: AT0 })
    const trail = await same(async (s, step) => {
      const id = await s.create('F', '# T\n\n## A\n\nAlpha sentence. Keep me.\n\n## B\n\nBeta sentence.\n')
      const key = 'writer:article:' + id
      const folder = (await s.memory.get(key)) as Record<string, string>
      const meta = JSON.parse(folder['article.meta.json']!)
      meta.claims = [claim('c1', 'Alpha sentence.', false), claim('c2', 'Beta sentence.', false), claim('c3', 'Words long gone.', true), claim('c4', 'Also gone.', false)]
      meta.links = [link('l1', ['section', 's2'], ['section', 's3'], 'proposed'), link('l2', ['section', 's2'], ['section', 's3'], 'confirmed'), link('l3', ['claim', 'c4'], ['section', 's2'], 'drawn'), link('l4', ['section', 's1'], ['section', 's2'], 'proposed'), link('l5', ['claim', 'c1'], ['source', 'src1'], 'proposed')]
      await s.memory.set(key, { ...folder, 'article.meta.json': JSON.stringify(meta, null, 2) })
      await step('seeded', await s.history(id))
      await s.update(id, '# T\n\n## A\n\nIntro words. Alpha sentence. Keep me.\n\n## B\n\nBeta changed.\n')
      await step('edited', await s.history(id))
    })
    const after = metaAfter(trail, 'edited')
    expect(after.claims.map((c: { id: string; position: number }) => [c.id, c.position])).toEqual([['c1', 24], ['c3', 0]])
    expect(after.links.map((l: { id: string }) => l.id)).toEqual(['l2', 'l5'])
  })

  it('a text whose source has no passage file is refused as incomplete, with the same words', async () => {
    const a = aielia.folder.loadArticleFolder({ 'article.md': MD, 'article.meta.json': META_TEXT })
    const g = generated.loadText({ 'article.md': MD, 'article.meta.json': META_TEXT })
    expect(a).toEqual({ ok: false, reason: 'Stored source passages are missing: sources/src1.txt.' })
    expect(g).toEqual(a)
  })

  it('old ids (wc1, wx1) are given the form that names their article on load, and what refers to them follows, the same on both sides', async () => {
    const old = withMeta((m) => {
      ;(m.comments as Array<Record<string, unknown>>)[0]!.id = 'wc1'
      ;(m.corrections as Array<Record<string, unknown>>)[0]!.id = 'wx1'
      ;((m.suggestions as Array<Record<string, unknown>>)[0]!).commentIds = ['wc1']
    })
    const folder = { ...fixtureFolder(), 'article.meta.json': old }
    const a = aielia.folder.loadArticleFolder(folder)
    const g = generated.loadText(folder)
    if (!a.ok || !g.ok) throw new Error('could not read')
    expect(a.bundle.meta.comments[0]!.id).toBe('wc1@a-1a2b3c4d')
    expect(g.bundle.meta.comments[0].id).toBe('wc1@a-1a2b3c4d')
    expect(g.bundle.meta.corrections[0].id).toBe('wx1@a-1a2b3c4d')
    expect(g.bundle.meta.suggestions[0].commentIds).toEqual(a.bundle.meta.suggestions[0]!.commentIds)
    expect(generated.serializeText(g.bundle)).toEqual(aielia.folder.serializeArticle(a.bundle))
    // safe to run again: a text already in the new form is read as it is
    const again = generated.loadText(generated.serializeText(g.bundle))
    expect(again.ok && again.bundle.meta.comments[0].id).toBe('wc1@a-1a2b3c4d')
  })

  it('history: every row says what changed since the version before it, and the readiness counts claims, the same on both sides', async () => {
    const trail = await same(async (s, step) => {
      const id = await s.create('H', '# Title\n\nOne claim here.\n')
      await s.saveVersion(id, 'first')
      await s.update(id, '# Title\n\nOne claim here.\n\n## More\n\nNew words.\n')
      await s.saveVersion(id, 'second')
      await step('history', await s.history(id))
    })
    const rows = trail.find(([l]) => l === 'history')![1] as Array<{ change: { first: boolean; sections: string[] } }>
    expect(rows.map((r) => r.change.first)).toEqual([false, true])
    expect(rows[0]!.change.sections).toContain('More')
  })

  it('readiness: factual claims with no source, and with a doubtful check, are counted from the stored claims and sources, the same on both sides', async () => {
    const claim = (id: string, kind: string, sourceStatus: string, check?: object): Record<string, unknown> => ({ id, sectionId: 's1', quote: 'q ' + id, position: 0, kind, author: 'model', authorAt: AT0, confirmed: false, sourceStatus, ...(check ? { check } : {}) })
    const folder = (extra: Record<string, unknown>): Record<string, string> => ({ ...fixtureFolder(), 'article.meta.json': withMeta((m) => Object.assign(m, extra)) })
    const meta = {
      sources: [{ id: 'src1', kind: 'web', passage: 'p', fingerprint: 'f1', trust: 'normal', freshness: 'current' }],
      claims: [claim('c1', 'factual', 'none'), claim('c2', 'opinion', 'none'), claim('c3', 'factual', 'attached'), claim('c4', 'factual', 'supported'), claim('c5', 'factual', 'supported', { ranAt: AT0, model: 'm', reason: 'r', claimText: 'q c5', sourceFingerprints: { src1: 'f1' } }), claim('c6', 'factual', 'supported', { ranAt: AT0, model: 'm', reason: 'r', claimText: 'q c6', sourceFingerprints: { src1: 'old' } })],
    }
    const a = aielia.folder.loadArticleFolder(folder(meta))
    const g = generated.loadText(folder(meta))
    if (!a.ok || !g.ok) throw new Error('could not read')
    const ra = aielia.rules.computeReadiness(a.bundle.meta)
    expect(ra).toMatchObject({ unsourcedFactualClaims: 1, staleOrUnsupportedClaims: 2 })
    // the generated store records the counts when it snapshots: save a version of a text that holds these claims
    const side = generatedSide(generated)
    await side.memory.set('writer:article:a-1', generated.serializeText(g.bundle))
    await side.saveVersion('a-1', 'v')
    const row = ((await side.history('a-1')) as Array<{ readiness: Record<string, number> }>)[0]!
    expect(row.readiness).toMatchObject({ unsourcedFactualClaims: ra.unsourcedFactualClaims, staleOrUnsupportedClaims: ra.staleOrUnsupportedClaims, openComments: ra.openComments })
  })
})
