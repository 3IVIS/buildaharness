/**
 * Part: looking after a text's sources, over ports. Opening a page or a file as a new text, keeping only some lines of a source, reading the web
 * sources again before publishing (at most a limit, one after another), reading again the files stored from a folder, and looking for pages that
 * might back a claim. Generic over the app's source type: what a source is, how a page becomes text, where it is stored and every refusal's wording
 * are the app's. A source's text is outside text: nothing here follows an instruction in it.
 */

// ---- opening a page or a file as a new text

export interface ImportWords {
  badAddress: string
  noReader: string
  couldNotRead: (message: string) => string
  noText: string
}

export interface ImportPagePorts {
  isAddress(address: string): boolean
  /** Absent where no page can be read. */
  fetchWeb?: (url: string) => Promise<string>
  /** The address to fetch (a repository file link is fetched raw). */
  fetchAddress(url: string): string
  toArticle(text: string, address: string): { title: string; markdown: string }
  maxHtmlChars: number
  maxTextChars: number
  maxTitleChars: number
  create(title: string, markdown: string): Promise<string>
  /** Keeps the address as a source marked as where the text came from. */
  addSource(id: string, source: { address: string; passage: string }): Promise<unknown>
  maxPassageChars: number
  words: ImportWords
}

/** `cutAt` is set when only the first part was brought in: the number of characters kept at most. */
export type ImportResult = { ok: true; id: string; cutAt?: number } | { ok: false; reason: string }

export const NOT_TEXT_REASON = 'That file is not a text file, so it cannot be read as one.'

/** A file read as text that is not text: a null character, or a good share of characters that could not be decoded. */
export function unreadableAsText(text: string): boolean {
  const head = text.slice(0, 20000)
  if (head.includes('\u0000')) return true
  let bad = 0
  for (const ch of head) if (ch === '\uFFFD') bad++
  return bad > 5 && bad > head.length / 50
}

/** Pulls a page in as a new text: its text becomes the text, and its address is kept as a source. Nothing in the text is treated as checked. */
export async function importPage(address: string, ports: ImportPagePorts): Promise<ImportResult> {
  const url = address.trim()
  if (!ports.isAddress(url)) return { ok: false, reason: ports.words.badAddress }
  if (!ports.fetchWeb) return { ok: false, reason: ports.words.noReader }
  let text: string
  try {
    text = await ports.fetchWeb(ports.fetchAddress(url))
  } catch (e) {
    return { ok: false, reason: ports.words.couldNotRead(e instanceof Error ? e.message : String(e)) }
  }
  const page = ports.toArticle(text.slice(0, ports.maxHtmlChars), url)
  const cut = text.length > ports.maxHtmlChars || page.markdown.length > ports.maxTextChars
  page.markdown = page.markdown.slice(0, ports.maxTextChars)
  if (!page.markdown.trim()) return { ok: false, reason: ports.words.noText }
  const id = await ports.create(page.title.slice(0, ports.maxTitleChars), page.markdown)
  await ports.addSource(id, { address: url, passage: page.markdown.slice(0, ports.maxPassageChars) })
  return { ok: true, id, ...(cut ? { cutAt: ports.maxTextChars } : {}) }
}

export interface ImportFilePorts {
  /** Whether a file of this name can be opened to edit. */
  supported(name: string): boolean
  toArticle(text: string, name: string): { title: string; markdown: string }
  maxHtmlChars: number
  maxTextChars: number
  maxTitleChars: number
  create(title: string, markdown: string): Promise<string>
  words: { unsupported: string; noText: string }
}

/** A file the person opens to edit becomes a new text; the page's title names it unless it is too long or only the file's own name. */
export async function importTextFile(name: string, text: string, ports: ImportFilePorts): Promise<ImportResult> {
  if (!ports.supported(name)) return { ok: false, reason: ports.words.unsupported }
  if (unreadableAsText(text)) return { ok: false, reason: NOT_TEXT_REASON }
  const page = ports.toArticle(text.slice(0, ports.maxHtmlChars), name)
  const cut = text.length > ports.maxHtmlChars || page.markdown.length > ports.maxTextChars
  page.markdown = page.markdown.slice(0, ports.maxTextChars)
  if (!page.markdown.trim()) return { ok: false, reason: ports.words.noText }
  const base = name.replace(/\.[^./]+$/, '')
  const id = await ports.create(page.title.length <= ports.maxTitleChars && page.title !== name ? page.title : base, page.markdown)
  return { ok: true, id, ...(cut ? { cutAt: ports.maxTextChars } : {}) }
}

// ---- keeping some lines of a source

export interface LinesWords {
  wrongKind: string
  noReader: string
  dropAgain: string
  notInText: string
}

export interface SourceLinesPorts<S, R = { start: number; end: number }> {
  /** The kinds a range of lines can be kept from. */
  kinds: readonly string[]
  isReadable(source: S): boolean
  fetchWeb?: (url: string) => Promise<string>
  /** The address to fetch for a source. */
  fetchAddress(source: S): string
  maxChars: number
  slice(full: string, range: R): string
  /** The source with its new passage taken and its held text cleared. */
  take(next: S, passage: string): Promise<void>
  words: LinesWords
}

type Ranged<R> = { kind: string; passage?: string; lines?: R }

/**
 * Keeps only some lines of a source (`undefined` clears the range). A source with an address is read again to take them (or to widen them); a
 * dropped file can be narrowed from the text stored but not widened. The new passage replaces the old one, as the person's own edit does.
 */
export async function keepSourceLines<S extends Ranged<R>, R = { start: number; end: number }>(source: S, range: R | undefined, ports: SourceLinesPorts<S, R>): Promise<{ ok: boolean; reason?: string }> {
  if (!ports.kinds.includes(source.kind)) return { ok: false, reason: ports.words.wrongKind }
  const next = { ...source, lines: range, fetchedPassage: undefined } as S
  if (!range) delete next.lines
  let full: string | undefined
  if (ports.isReadable(source)) {
    if (!ports.fetchWeb) return { ok: false, reason: ports.words.noReader }
    try {
      full = (await ports.fetchWeb(ports.fetchAddress(source))).slice(0, ports.maxChars).trim()
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : String(e) }
    }
  } else if (source.passage !== undefined && !source.lines && range) full = source.passage
  else if (source.passage !== undefined && !range && !source.lines) return { ok: true }
  else return { ok: false, reason: ports.words.dropAgain }
  const passage = range ? ports.slice(full, range) : full
  if (!passage.trim()) return { ok: false, reason: ports.words.notInText }
  await ports.take(next, passage)
  return { ok: true }
}

// ---- reading sources again

export interface SourceRecheckTally {
  read: number
  unchanged: number
  /** Addresses whose page text differs from what was stored. */
  changed: string[]
  unreachable: string[]
  /** Sources not read: no page reader here, or past the limit. */
  skipped: number
}

/** Reads every readable source again, one after another, at most `limit`; the tally says what to look at. Nothing is blocked. */
export async function recheckSources<S extends { id: string; address?: string }>(sources: readonly S[], ports: { isReadable(s: S): boolean; hasReader: boolean; read(id: string): Promise<string>; limit?: number }): Promise<SourceRecheckTally> {
  const limit = ports.limit ?? 30
  const tally: SourceRecheckTally = { read: 0, unchanged: 0, changed: [], unreachable: [], skipped: 0 }
  const web = sources.filter(ports.isReadable)
  if (!ports.hasReader) return { ...tally, skipped: web.length }
  for (const s of web.slice(0, limit)) {
    const status = await ports.read(s.id)
    if (status === 'read') tally.read++
    else if (status === 'unchanged') tally.unchanged++
    else if (status === 'changed') tally.changed.push(s.address as string)
    else if (status === 'unreachable') tally.unreachable.push(s.address as string)
  }
  tally.skipped = Math.max(0, web.length - limit)
  return tally
}

/** Reads again every source stored from a folder; changed files wait for the person, files that are gone are reported. */
export async function recheckFolderSources<S extends { address?: string }>(sources: readonly S[], ports: { pathOf(s: S): string | undefined; read(path: string): Promise<string | undefined>; offer(address: string, text: string): Promise<string> }): Promise<{ unchanged: number; changed: string[]; missing: string[] }> {
  const report = { unchanged: 0, changed: [] as string[], missing: [] as string[] }
  for (const s of sources) {
    const path = ports.pathOf(s)
    if (path === undefined) continue
    const text = await ports.read(path)
    if (text === undefined) {
      report.missing.push(s.address as string)
      continue
    }
    const status = await ports.offer(s.address as string, text)
    if (status === 'changed') report.changed.push(s.address as string)
    else report.unchanged++
  }
  return report
}

// ---- finding pages that might back a claim

export interface CandidateWords {
  noClaim: (id: string) => string
  noSearch: string
}

export type CandidateResult<T> = { status: 'found' | 'unavailable' | 'failed'; results: T[]; reason?: string }

/** Looks for pages that might back a claim: a web search on the claim's own words (no model call), leaving out pages already stored. Nothing is stored. */
export async function findCandidates<T>(claim: { quote: string } | undefined, claimId: string, ports: { search?: (query: string) => Promise<unknown[]>; queryFor(quote: string): string; have: ReadonlySet<unknown>; usable(results: unknown[], have: ReadonlySet<unknown>): T[]; words: CandidateWords }): Promise<CandidateResult<T>> {
  if (!claim) return { status: 'failed', results: [], reason: ports.words.noClaim(claimId) }
  if (!ports.search) return { status: 'unavailable', results: [], reason: ports.words.noSearch }
  const query = ports.queryFor(claim.quote)
  try {
    return { status: 'found', results: ports.usable(await ports.search(query), ports.have) }
  } catch (e) {
    return { status: 'failed', results: [], reason: e instanceof Error ? e.message : String(e) }
  }
}
