// Documents of a folder as items a judgement can be run over (README.md, "Documents of a folder"). Browser-safe: all I/O goes
// through FsBackend. Every document's text, and its name, is outside content: it only leaves here wrapped, and only past the gate.
import type { FsBackend } from '../memory/fs-backend'
import { htmlToMarkdown } from '../web-html'
import { looksBinary } from './file-changes'
import { sha256Hex } from './canonical'
import { buildModelInput, type ModelInput, type ReadGate } from './untrusted'
import { assertRealPathInWorkspace, resolveInWorkspace, comparableRealPath } from './workspace-path'

/** A document found in the folder. No text yet: the gate is asked about this, before anything is read. */
export interface DocumentRef {
  /** Path relative to the folder, with `/`. Stable between runs while the file is not moved. */
  id: string
  /** The path to read. */
  path: string
  /** The last path segment. Outside content: show it escaped (`escapeFileName`), and to a model only inside the wrapper. */
  name: string
  /** Lower case with the dot, e.g. `.md`. */
  extension: string
  /** Bytes, as listed. */
  size: number
}

export interface DocumentText {
  ref: DocumentRef
  /** Plain text or markdown. Not wrapped: use `documentModelInput` to show it to a model. */
  text: string
  /** The text was cut at `maxChars`. */
  truncated: boolean
}

export type DocumentGate = ReadGate<DocumentRef, string>

/** Turns the file at `path` into text, for formats this part cannot read itself (Word, PDF). It must not follow links or read elsewhere. */
export type DocumentExtractor = (path: string, ref: DocumentRef) => Promise<string>

export interface DocumentFolder {
  fs: FsBackend
  root: string
  /** With the dot. Default: `.txt .md .markdown .html .htm`. Every key of `extractors` is accepted too. */
  extensions?: string[]
  extractors?: Record<string, DocumentExtractor>
  /** Permission and exclusion. Asked of every document before it is read or listed as readable. Default: all may be read. */
  mayRead?: DocumentGate
  /** Files in one listing (default 1000). Over it the listing is `truncated`. */
  maxFiles?: number
  /** Folder levels below the root (default 6). */
  maxDepth?: number
  /** Entries read from one folder (default 5000). */
  maxEntriesPerFolder?: number
  /** A larger file is skipped, not read (default 1,000,000). */
  maxFileBytes?: number
  /** Text kept per document (default 100,000 characters). */
  maxChars?: number
  /** Markup read of an HTML page (default 50,000 characters): the HTML reader slows down quadratically on hostile markup. The rest is cut and the text is `truncated`. */
  maxHtmlChars?: number
  /** Folder names never entered. Default: the app's own bookkeeping folders, `.git`, `node_modules`. */
  skipFolders?: string[]
  /** Names starting with a dot (default false). */
  includeHidden?: boolean
}

export interface DocumentListing {
  documents: DocumentRef[]
  /** Everything left out, with why. Paths are for the person: escape them before a model sees one. */
  skipped: { path: string; reason: string }[]
  /** Set when the listing stopped early: what is listed is then not everything. */
  truncated?: string
}

export type DocumentRead = { ok: true; document: DocumentText } | { ok: false; reason: string }

export const DOCUMENT_DEFAULT_EXTENSIONS = ['.txt', '.md', '.markdown', '.html', '.htm']
export const DOCUMENT_DEFAULT_SKIP_FOLDERS = ['.pending-actions', '.undo-log', '.changes', '.git', 'node_modules']
const DEFAULTS = { maxFiles: 1000, maxDepth: 6, maxEntriesPerFolder: 5000, maxFileBytes: 1_000_000, maxChars: 100_000, maxHtmlChars: 50_000 }

/** Characters that hide or reorder text in a name: controls, line separators, zero-width and bidirectional marks, the byte-order mark. */
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff\ufffd]/gu

/** A name or path that is safe to show a person: backslashes doubled, hidden characters as `\u{..}`. Different names give different text. */
export function escapeFileName(name: string): string {
  return name.replace(/\\/g, '\\\\').replace(HIDDEN, (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`)
}

/**
 * The name a model was shown (`escapeFileName`) read back as the real name. Anything that is not an escape stays as it is, so a
 * model that answers with an ordinary name unchanged gives the same name.
 */
export function unescapeFileName(shown: string): string {
  return shown.replace(/\\\\|\\u\{([0-9a-f]+)\}/g, (_match, hex?: string) => {
    if (!hex) return '\\'
    const code = Number.parseInt(hex, 16)
    return code <= 0x10ffff ? String.fromCodePoint(code) : _match
  })
}

const extensionOf = (name: string): string => {
  const dot = name.lastIndexOf('.')
  return dot <= 0 ? '' : name.slice(dot).toLowerCase()
}
const settings = (folder: DocumentFolder) => ({ ...DEFAULTS, ...Object.fromEntries(Object.entries(folder).filter(([, v]) => v !== undefined)) }) as typeof DEFAULTS & DocumentFolder
const accepted = (folder: DocumentFolder): Set<string> =>
  new Set([...(folder.extensions ?? DOCUMENT_DEFAULT_EXTENSIONS), ...Object.keys(folder.extractors ?? {})].map((e) => e.toLowerCase()))
const gateOf = (folder: DocumentFolder): DocumentGate => folder.mayRead ?? (() => ({ ok: true }))

/** A gate that refuses documents by path: a folder name (any level), a file name, or a path prefix relative to the folder. Compared as written, case-folded. */
export function excludingGate(excluded: string[]): DocumentGate {
  const list = excluded.map((e) => e.replace(/^\/+|\/+$/g, '').toLowerCase()).filter(Boolean)
  return (ref) => {
    const id = ref.id.toLowerCase()
    const segments = id.split('/')
    const hit = list.some((e) => (e.includes('/') ? id === e || id.startsWith(`${e}/`) : segments.includes(e)))
    return hit ? { ok: false, reason: 'excluded' } : { ok: true }
  }
}

/**
 * The documents under the folder. Links are never followed (a link to a file or folder, inside or outside, is skipped), so a
 * link loop cannot be walked. Hidden names, folders to skip, unknown extensions and large files are skipped and reported.
 * Order is by name, so the same folder gives the same list. Needs `fs.stat`.
 */
export async function listDocuments(folder: DocumentFolder): Promise<DocumentListing> {
  const { fs } = folder
  if (!fs.stat) throw new Error('listDocuments needs a file backend with stat')
  const stat = fs.stat.bind(fs)
  const o = settings(folder)
  const wanted = accepted(folder)
  const skip = new Set((folder.skipFolders ?? DOCUMENT_DEFAULT_SKIP_FOLDERS).map((n) => n.toLowerCase()))
  const gate = gateOf(folder)
  const root = resolveInWorkspace(folder.root, folder.root)
  const out: DocumentListing = { documents: [], skipped: [] }
  const realRoot = fs.realpath ? await fs.realpath(root).then(comparableRealPath, () => undefined) : undefined
  if (fs.realpath && realRoot === undefined) throw new Error('The folder cannot be resolved')
  const stop = (reason: string): void => { out.truncated ??= reason }

  async function walk(dir: string, realDir: string | undefined, rel: string, depth: number): Promise<void> {
    let names: string[]
    try {
      names = [...(await fs.readDir(dir))].sort()
    } catch {
      out.skipped.push({ path: rel || '.', reason: 'could not read this folder' })
      return
    }
    if (names.length > o.maxEntriesPerFolder) {
      stop(`${rel || '.'} has more than ${o.maxEntriesPerFolder} entries`)
      names = names.slice(0, o.maxEntriesPerFolder)
    }
    for (const name of names) {
      if (out.truncated && out.documents.length >= o.maxFiles) return
      const id = rel ? `${rel}/${name}` : name
      if (name === '' || name === '.' || name === '..' || /[/\\\u0000]/.test(name)) { out.skipped.push({ path: id, reason: 'file name not supported' }); continue }
      if (!folder.includeHidden && name.startsWith('.')) { out.skipped.push({ path: id, reason: 'hidden' }); continue }
      const path = `${dir}/${name}`
      let realPath: string | undefined
      if (fs.realpath) {
        try {
          realPath = comparableRealPath(await fs.realpath(path))
        } catch {
          out.skipped.push({ path: id, reason: 'a link that cannot be followed' })
          continue
        }
        // A link, inside the folder or not, resolves to somewhere other than its own place.
        if (realPath !== `${realDir}/${name}`) { out.skipped.push({ path: id, reason: 'a link: links are not followed' }); continue }
      }
      let info: { isDirectory: boolean; size: number } | undefined
      try {
        info = await stat(path)
      } catch {
        out.skipped.push({ path: id, reason: 'could not stat this path' })
        continue
      }
      if (!info) continue
      if (info.isDirectory) {
        if (skip.has(name.toLowerCase())) { out.skipped.push({ path: id, reason: 'folder skipped' }); continue }
        if (depth >= o.maxDepth) { out.skipped.push({ path: id, reason: `deeper than ${o.maxDepth} levels` }); continue }
        await walk(path, realPath, id, depth + 1)
        continue
      }
      const extension = extensionOf(name)
      if (!wanted.has(extension)) { out.skipped.push({ path: id, reason: 'not a document type' }); continue }
      if (info.size > o.maxFileBytes) { out.skipped.push({ path: id, reason: `larger than ${o.maxFileBytes} bytes` }); continue }
      if (out.documents.length >= o.maxFiles) { stop(`more than ${o.maxFiles} documents`); return }
      const ref: DocumentRef = { id, path, name, extension, size: info.size }
      const decision = gate(ref)
      if (decision.ok !== true) { out.skipped.push({ path: id, reason: decision.reason }); continue }
      out.documents.push(ref)
    }
  }
  await walk(root, realRoot, '', 0)
  return out
}

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g

/** Plain text, markdown and HTML as text; anything an extractor was given for its extension. */
async function extract(folder: DocumentFolder, ref: DocumentRef, raw: string | undefined, maxHtml: number): Promise<{ text: string; cut: boolean }> {
  const extractor = folder.extractors?.[ref.extension]
  if (extractor) return { text: await extractor(ref.path, ref), cut: false }
  if (raw === undefined) throw new Error('vanished')
  if (ref.extension === '.html' || ref.extension === '.htm') return { text: htmlToMarkdown(raw.slice(0, maxHtml)), cut: raw.length > maxHtml }
  return { text: raw, cut: false }
}

/**
 * One document's text. The gate is asked first and a refused document is never opened. A file that grew past the limit, vanished,
 * is not text, or cannot be read is a refusal with a reason, not a throw. The path is checked again here, links included.
 */
export async function readDocument(folder: DocumentFolder, ref: DocumentRef): Promise<DocumentRead> {
  const o = settings(folder)
  const decision = gateOf(folder)(ref)
  if (decision.ok !== true) return { ok: false, reason: decision.reason }
  try {
    const path = resolveInWorkspace(folder.root, ref.path)
    await assertRealPathInWorkspace(folder.fs, folder.root, path)
    const info = await folder.fs.stat?.(path)
    if (!info || info.isDirectory) return { ok: false, reason: 'no longer a file' }
    if (info.size > o.maxFileBytes) return { ok: false, reason: `larger than ${o.maxFileBytes} bytes` }
    const extractor = folder.extractors?.[ref.extension]
    const raw = extractor ? undefined : await folder.fs.readTextFile(path)
    if (!extractor && raw === undefined) return { ok: false, reason: 'no longer a file' }
    if (raw !== undefined && raw.length > o.maxFileBytes) return { ok: false, reason: `larger than ${o.maxFileBytes} bytes` }
    if (raw !== undefined && looksBinary(raw)) return { ok: false, reason: 'not text' }
    const extracted = await extract(folder, ref, raw?.replace(/^\ufeff/, ''), o.maxHtmlChars)
    let text = extracted.text.replace(/\r\n?/g, '\n').replace(CONTROL, '')
    let truncated = extracted.cut
    if (text.length > o.maxChars) {
      let end = o.maxChars
      // Not between the halves of a surrogate pair.
      if (/[\ud800-\udbff]/.test(text[end - 1] ?? '')) end -= 1
      text = text.slice(0, end)
      truncated = true
    }
    return { ok: true, document: { ref, text: text.trim(), truncated } }
  } catch (e) {
    return { ok: false, reason: `could not be read: ${e instanceof Error ? e.message : String(e)}` }
  }
}

/** What a model is shown of a document: its name and text, between the outside-content tags, past the gate. A refusal has no text. */
export async function documentModelInput(folder: DocumentFolder, ref: DocumentRef): Promise<ModelInput<string>> {
  const read = await readDocument(folder, ref)
  if (!read.ok) return { ok: false, reason: read.reason }
  const gate = gateOf(folder)
  return buildModelInput(read.document, (d) => gate(d.ref), (d) => `Document: ${escapeFileName(d.ref.id)}\n\n${d.text}${d.truncated ? '\n\n[The text was cut here.]' : ''}`)
}

/**
 * The pieces of a `JudgeSpec` for documents: `id`, `basis`, `render`, which gives the wrapped text or a skip with the reason, and
 * `readId` (the model is shown the id escaped; this reads its answer back). Spread into the spec.
 *
 * `basis` says when a document is judged again. `content` (the default) is a hash of the text a model would be shown (`content:<hash>`),
 * so any edit is noticed, at the price of reading the document once more; a document that cannot be read has the basis `size:<bytes>`.
 * A change past `maxChars` is not noticed. `size` is the file size alone (`<bytes>`, the old behaviour): an edit that keeps the size is not
 * noticed. A record kept under one of the two is not current under the other: it is judged again once.
 */
export function documentJudgeParts(folder: DocumentFolder, options: { basis?: 'size' | 'content' } = {}): {
  id(ref: DocumentRef): string
  basis(ref: DocumentRef): string | Promise<string>
  render(ref: DocumentRef): Promise<{ text: string } | { skip: string }>
  /** The id as the model was shown it, back to the document's id: the spec's `readId`, so `entryId` can return the entry's text as it is. */
  readId(shown: string): string
} {
  const byContent = (options.basis ?? 'content') === 'content'
  return {
    id: (ref) => ref.id,
    basis: byContent
      ? async (ref) => {
          const read = await readDocument(folder, ref)
          return read.ok ? `content:${(await sha256Hex(`${read.document.text}\u0000${read.document.truncated}`)).slice(0, 32)}` : `size:${ref.size}`
        }
      : (ref) => String(ref.size),
    readId: unescapeFileName,
    async render(ref) {
      const input = await documentModelInput(folder, ref)
      return input.ok ? { text: input.text } : { skip: input.reason }
    },
  }
}
