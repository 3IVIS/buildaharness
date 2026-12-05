import { defineTextFolder } from '@buildaharness/runtime'
import { ARTICLE_META_VERSION, parseArticleMeta, type ArticleMeta, type Source } from './article-model.js'
import type { Snapshot } from './article-rules.js'

/**
 * The portable form of one article (article-model plan, section 2): a small folder, represented here as a map from
 * path to text so the browser database, an exported folder and the terminal runner all use the same layout.
 *
 *   article.md              the text, ordinary Markdown
 *   article.meta.json       everything else, with its own format version
 *   sources/<id>.txt        stored source passages, kept out of the main metadata file
 *   versions/<n>.json       published snapshots and checkpoints
 *
 * Loading either succeeds completely or refuses with a message naming what could not be read. Nothing is partly loaded.
 */

export type ArticleFolder = Record<string, string>

export interface ArticleBundle {
  markdown: string
  meta: ArticleMeta
  snapshots: Snapshot[]
}

export type FolderLoad = { ok: true; bundle: ArticleBundle } | { ok: false; reason: string }

/** The layout on the shared `text_folder` part: this app's file names, and how to read its metadata and its versions. */
const articleFolder = defineTextFolder<ArticleMeta, Source, Snapshot>({
  textPath: 'article.md',
  metaPath: 'article.meta.json',
  sourcesOf: (meta) => meta.sources,
  withSources: (meta, sources) => ({ ...meta, sources }),
  passageOf: (s) => s.passage,
  withoutPassage: (s) => {
    const { passage: _passage, ...rest } = s
    return rest
  },
  withPassage: (s, passage) => ({ ...s, passage }),
  hadPassage: (s) => s.fingerprint !== undefined,
  readMeta: parseArticleMeta,
  readVersion(snap, path) {
    const s = snap as Partial<Snapshot> | null
    if (!s || typeof s.markdown !== 'string' || typeof s.at !== 'string' || (s.kind !== 'published' && s.kind !== 'checkpoint')) return { ok: false, reason: `${path} is not a readable snapshot.` }
    const inner = parseArticleMeta(s.meta)
    if (!inner.ok) return { ok: false, reason: `${path}: ${inner.reason}` }
    return { ok: true, version: { kind: s.kind, label: s.label, at: s.at, markdown: s.markdown, meta: inner.meta, readiness: s.readiness as Snapshot['readiness'] } }
  },
})

export const serializeArticle = (bundle: ArticleBundle): ArticleFolder => articleFolder.serialize(bundle)

export const loadArticleFolder = (folder: ArticleFolder): FolderLoad => articleFolder.load(folder)

export { ARTICLE_META_VERSION }
