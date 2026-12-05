// Pins the stored formats of Aielia Write (stage 0 of plans/aielia_as_design_write.md), as ../stored-formats.test.ts does for Chat.
// The fixtures are literal JSON text of what an article holds at formatVersion 1: the folder map (`article.md`, `article.meta.json`,
// `sources/<id>.txt`, `versions/<nnnn>.json`), the keys in the memory store (`writer:article:<id>`, `writer:index`, `writer:setting:<key>`),
// the permissions (`writer:permissions`) and the chat records held between turns (`writer:active-article`, `writer:pending-ops`; the
// per-article step queue itself is in memory and stores nothing). A change to what is read or written fails here first.
// Share-or-keep (2026-12-02): the layout stays Write's own, the version check runs on the shared `parts.versioned_format`.
import { describe, it, expect } from 'vitest'
import { InMemoryAdapter } from '@buildaharness/runtime'
import { loadArticleFolder, serializeArticle, type ArticleFolder } from './article-folder.js'
import { ARTICLE_META_VERSION, migrateCommentIds, migrateCorrectionIds, parseArticleMeta } from './article-model.js'
import { createMemoryAdapterArticleStore } from './article-memory-store.js'
import { createArticleChatPort } from './article-service.js'
import { loadPermissions, savePermissions, DEFAULT_WRITE_PERMISSIONS } from './write-permissions.js'

const AT = '2026-11-01T10:00:00.000Z'

/** Literal text of an `article.meta.json` as the app writes it (2-space JSON, keys in the schema's order, no absent optional fields). */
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
        "at": "${AT}"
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
      "authorAt": "${AT}",
      "confirmed": false,
      "sourceStatus": "supported",
      "check": {
        "ranAt": "${AT}",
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
      "readAt": "${AT}",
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
      "capturedAt": "${AT}"
    }
  ],
  "corrections": [
    {
      "id": "wx1@a-1a2b3c4d",
      "articleId": "a-1a2b3c4d",
      "kind": "say_so",
      "trust": "lower",
      "note": "p99 is 41 ms after a re-run",
      "capturedAt": "${AT}"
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
      "createdAt": "${AT}"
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
      "createdAt": "${AT}"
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
      "createdAt": "${AT}"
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
      "createdAt": "${AT}"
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
      "createdAt": "${AT}"
    }
  ],
  "ideas": [],
  "scratchpad": "notes"
}`

const SNAPSHOT_TEXT = (kind: string): string => `{"kind":"${kind}","label":"first","at":"${AT}","markdown":"# Post\\n","meta":${JSON.stringify(JSON.parse(META_TEXT))},"readiness":{"unsourcedFactualClaims":0,"staleOrUnsupportedClaims":0,"openComments":1,"sectionsNeedingReview":1}}`

const MD = '# Latency\n\nThe p99 was 18 ms.\n'

const folder = (): ArticleFolder => ({
  'article.md': MD,
  'article.meta.json': META_TEXT,
  'sources/src1.txt': 'a passage',
  'versions/0001.json': SNAPSHOT_TEXT('published'),
  'versions/0002.json': SNAPSHOT_TEXT('checkpoint'),
})

const withMeta = (change: (m: Record<string, unknown>) => void): string => {
  const m = JSON.parse(META_TEXT) as Record<string, unknown>
  change(m)
  return JSON.stringify(m, null, 2)
}

describe('article folder at formatVersion 1', () => {
  it('loads every fixture shape: sections, claims, sources with and without a passage file, comments, corrections, suggestions in each state', () => {
    const r = loadArticleFolder(folder())
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const { meta, markdown, snapshots } = r.bundle
    expect(markdown).toBe(MD)
    expect(meta.formatVersion).toBe(1)
    expect(ARTICLE_META_VERSION).toBe(1)
    expect(meta.sources.find((s) => s.id === 'src1')?.passage).toBe('a passage')
    expect(meta.sources.find((s) => s.id === 'src2')?.passage).toBeUndefined()
    expect(meta.suggestions.map((s) => s.state)).toEqual(['pending', 'accepted', 'stale', 'rejected', 'edited_accepted'])
    expect(meta.comments[0].id).toBe('wc1@a-1a2b3c4d')
    expect(meta.corrections[0].id).toBe('wx1@a-1a2b3c4d')
    expect(snapshots.map((s) => s.kind)).toEqual(['published', 'checkpoint'])
  })

  it('writes the same bytes back: the meta file without passages, the passage file, the snapshots in numbered files', () => {
    const r = loadArticleFolder(folder())
    if (!r.ok) throw new Error(r.reason)
    const out = serializeArticle(r.bundle)
    expect(Object.keys(out).sort()).toEqual(['article.md', 'article.meta.json', 'sources/src1.txt', 'versions/0001.json', 'versions/0002.json'])
    expect(out['article.md']).toBe(MD)
    expect(out['article.meta.json']).toBe(META_TEXT)
    expect(out['sources/src1.txt']).toBe('a passage')
    // A snapshot carries no version of its own: its meta holds the article's formatVersion, and nothing else is added.
    expect(Object.keys(JSON.parse(out['versions/0001.json']))).toEqual(['kind', 'label', 'at', 'markdown', 'meta', 'readiness'])
    expect(out['versions/0001.json']).toBe(JSON.stringify(JSON.parse(SNAPSHOT_TEXT('published'))))
    expect(JSON.parse(out['versions/0001.json']).meta.formatVersion).toBe(1)
  })

  it('reading what was written reads the same (round trip is stable)', () => {
    const first = loadArticleFolder(folder())
    if (!first.ok) throw new Error(first.reason)
    const again = loadArticleFolder(serializeArticle(first.bundle))
    expect(again).toEqual(first)
  })

  it('refuses a missing text, a missing meta, bad JSON, a missing passage file and a damaged snapshot, each with a reason', () => {
    const f = folder()
    expect(loadArticleFolder({ ...f, 'article.md': undefined as never })).toEqual({ ok: false, reason: 'The folder has no article.md.' })
    const noMeta = { ...f }; delete noMeta['article.meta.json']
    expect(loadArticleFolder(noMeta)).toEqual({ ok: false, reason: 'The folder has no article.meta.json.' })
    expect(loadArticleFolder({ ...f, 'article.meta.json': '{' })).toEqual({ ok: false, reason: 'article.meta.json is not valid JSON.' })
    const noPassage = { ...f }; delete noPassage['sources/src1.txt']
    expect(loadArticleFolder(noPassage)).toEqual({ ok: false, reason: 'Stored source passages are missing: sources/src1.txt.' })
    expect(loadArticleFolder({ ...f, 'versions/0001.json': '{"kind":"nope"}' })).toEqual({ ok: false, reason: 'versions/0001.json is not a readable snapshot.' })
    expect(loadArticleFolder({ ...f, 'versions/0001.json': 'x' })).toEqual({ ok: false, reason: 'versions/0001.json is not valid JSON.' })
  })

  it('refuses a meta of formatVersion 2 with the reason that says to update, in the file and in a snapshot', () => {
    const newer = withMeta((m) => { m.formatVersion = 2 })
    const r = loadArticleFolder({ ...folder(), 'article.meta.json': newer })
    expect(r).toEqual({ ok: false, reason: 'The metadata file is format version 2, newer than this app understands (1). Update the app to open it.' })
    const snap = JSON.parse(SNAPSHOT_TEXT('published'))
    snap.meta.formatVersion = 2
    const r2 = loadArticleFolder({ ...folder(), 'versions/0001.json': JSON.stringify(snap) })
    expect(r2).toMatchObject({ ok: false })
    expect((r2 as { reason: string }).reason).toMatch(/^versions\/0001\.json: The metadata file is format version 2/)
  })

  it('refuses a meta with no version, that is not an object, or damaged, naming the place', () => {
    expect(parseArticleMeta(null)).toEqual({ ok: false, reason: 'The metadata file is not a JSON object.' })
    expect(parseArticleMeta('x')).toMatchObject({ ok: false })
    expect(parseArticleMeta({ id: 'a' })).toEqual({ ok: false, reason: 'The metadata file has no format version.' })
    const damaged = JSON.parse(META_TEXT); damaged.status = 'lost'
    expect(parseArticleMeta(damaged)).toMatchObject({ ok: false, reason: expect.stringMatching(/^The metadata file is damaged at status: /) })
  })

  it('drops fields it does not know, as it always has (so a re-save rewrites them away)', () => {
    const extra = withMeta((m) => { m.futureField = 1 })
    const r = loadArticleFolder({ ...folder(), 'article.meta.json': extra })
    if (!r.ok) throw new Error(r.reason)
    expect(serializeArticle(r.bundle)['article.meta.json']).toBe(META_TEXT)
  })

  it('fills the one default: ideas is [] when the file has none', () => {
    const noIdeas = withMeta((m) => { delete m.ideas })
    const r = loadArticleFolder({ ...folder(), 'article.meta.json': noIdeas })
    if (!r.ok) throw new Error(r.reason)
    expect(r.bundle.meta.ideas).toEqual([])
  })
})

describe('id migrations (inside formatVersion 1: the version does not change)', () => {
  const old = (): string => withMeta((m) => {
    ;(m.comments as Array<Record<string, unknown>>)[0].id = 'wc1'
    ;(m.corrections as Array<Record<string, unknown>>)[0].id = 'wx1'
    ;((m.suggestions as Array<Record<string, unknown>>)[0]).commentIds = ['wc1']
  })

  it('gives an old wc1 and wx1 the form that names the article, and follows the suggestion that names the comment', () => {
    const r = loadArticleFolder({ ...folder(), 'article.meta.json': old() })
    if (!r.ok) throw new Error(r.reason)
    expect(r.bundle.meta.comments[0].id).toBe('wc1@a-1a2b3c4d')
    expect(r.bundle.meta.corrections[0].id).toBe('wx1@a-1a2b3c4d')
    expect(r.bundle.meta.suggestions[0].commentIds).toEqual(['wc1@a-1a2b3c4d'])
    expect(r.bundle.meta.formatVersion).toBe(1)
    // saved, it is exactly the new-form file
    expect(serializeArticle(r.bundle)['article.meta.json']).toBe(META_TEXT)
  })

  it('is idempotent: running again, or loading what was saved, changes nothing', () => {
    const r = loadArticleFolder({ ...folder(), 'article.meta.json': old() })
    if (!r.ok) throw new Error(r.reason)
    const { meta } = r.bundle
    expect(migrateCorrectionIds(migrateCommentIds(meta))).toEqual(meta)
    expect(migrateCommentIds(meta)).toBe(meta)
    expect(migrateCorrectionIds(meta)).toBe(meta)
    const again = loadArticleFolder(serializeArticle(r.bundle))
    expect(again).toEqual(r)
  })

  it('leaves an old id alone when the new one is already taken', () => {
    const clash = withMeta((m) => {
      const comments = m.comments as Array<Record<string, unknown>>
      comments.push({ ...comments[0], id: 'wc1' })
    })
    const r = loadArticleFolder({ ...folder(), 'article.meta.json': clash })
    if (!r.ok) throw new Error(r.reason)
    expect(r.bundle.meta.comments.map((c) => c.id)).toEqual(['wc1@a-1a2b3c4d', 'wc1'])
  })

  it('migrates snapshots the same way when they are read', () => {
    const snap = JSON.parse(SNAPSHOT_TEXT('published'))
    snap.meta.comments[0].id = 'wc1'
    const r = loadArticleFolder({ ...folder(), 'versions/0001.json': JSON.stringify(snap) })
    if (!r.ok) throw new Error(r.reason)
    expect(r.bundle.snapshots[0].meta.comments[0].id).toBe('wc1@a-1a2b3c4d')
  })
})

describe('keys in the memory store', () => {
  const mem = () => new InMemoryAdapter({ scope: 'thread', namespace: 'stored-formats' })

  it('keeps an article under writer:article:<id> as the folder map, the list under writer:index, settings under writer:setting:<key>', async () => {
    const memory = mem()
    const store = createMemoryAdapterArticleStore(memory)
    const r = loadArticleFolder(folder())
    if (!r.ok) throw new Error(r.reason)
    await store.save('a-1a2b3c4d', r.bundle)
    expect(await memory.get('writer:article:a-1a2b3c4d')).toEqual(serializeArticle(r.bundle))
    expect(await memory.get('writer:index')).toEqual([{ id: 'a-1a2b3c4d', title: 'Latency', name: 'Latency post' }])
    await store.setSetting('x', 42)
    expect(await memory.get('writer:setting:x')).toBe(42)
    expect(await store.load('a-1a2b3c4d')).toEqual(r.bundle)
  })

  it('reads an index and an article an earlier version stored, as literal values', async () => {
    const memory = mem()
    await memory.set('writer:index', [{ id: 'a-1', title: 'T' }, { nope: true }])
    await memory.set('writer:article:a-1', folder())
    const store = createMemoryAdapterArticleStore(memory)
    expect(await store.list()).toEqual([{ id: 'a-1', title: 'T' }])
    expect((await store.load('a-1'))?.meta.id).toBe('a-1a2b3c4d')
  })

  it('holds the chat records under writer:active-article and writer:pending-ops (a held list of capture ops; none is removed)', async () => {
    const memory = mem()
    const port = createArticleChatPort(createMemoryAdapterArticleStore(memory))
    await port.setActive('a-1')
    expect(await memory.get('writer:setting:writer:active-article')).toBe('a-1')
    const ops = [{ op: 'add_comment', text: 'check', label: 'C1' }] as never
    await port.setPending(ops)
    expect(await memory.get('writer:setting:writer:pending-ops')).toEqual([{ op: 'add_comment', text: 'check', label: 'C1' }])
    expect(await port.getPending()).toEqual([{ op: 'add_comment', text: 'check', label: 'C1' }])
    await port.setPending([])
    expect(await memory.get('writer:setting:writer:pending-ops')).toBeUndefined()
  })
})

describe('writer:permissions', () => {
  const mem = () => new InMemoryAdapter({ scope: 'thread', namespace: 'stored-formats-perm' })
  const storeOn = (memory: InMemoryAdapter) => createMemoryAdapterArticleStore(memory)

  it('is stored as the plain object under writer:permissions', async () => {
    const memory = mem()
    await savePermissions(storeOn(memory), { captureChat: false, autoCheck: true, recheckBeforePublish: false, spendCapUsd: 5 })
    expect(await memory.get('writer:setting:writer:permissions')).toEqual({ captureChat: false, autoCheck: true, recheckBeforePublish: false, spendCapUsd: 5 })
  })

  it('reads a record missing recheckBeforePublish as true, and nothing stored as the defaults', async () => {
    const memory = mem()
    expect(await loadPermissions(storeOn(memory))).toEqual(DEFAULT_WRITE_PERMISSIONS)
    await memory.set('writer:setting:writer:permissions', { captureChat: false, autoCheck: true })
    expect(await loadPermissions(storeOn(memory))).toEqual({ captureChat: false, autoCheck: true, recheckBeforePublish: true })
  })

  it('reads a damaged record as the defaults, and a cap that is not positive as damaged', async () => {
    const memory = mem()
    await memory.set('writer:setting:writer:permissions', { captureChat: 'yes' })
    expect(await loadPermissions(storeOn(memory))).toEqual(DEFAULT_WRITE_PERMISSIONS)
    await memory.set('writer:setting:writer:permissions', { captureChat: true, autoCheck: false, spendCapUsd: 0 })
    expect(await loadPermissions(storeOn(memory))).toEqual(DEFAULT_WRITE_PERMISSIONS)
  })
})
