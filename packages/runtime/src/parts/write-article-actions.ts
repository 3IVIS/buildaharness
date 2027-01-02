// The small actions of the Write screen that are a sequence over ports, not rendering: creating and renaming an article, choosing a folder and adding
// one of its files, detaching a repository, adding a note to the selected text, opening a version to view or compare, reading the style from the text,
// and growing and shrinking the selection by text units. The screen holds the state, the dialogs and the JSX; the order of the calls and what is said
// are decided here. Shared part (parts.write_article_actions).
import { folderFileNotice, sourcePlacedNotice } from './write-job-wording'
import { messages } from '../i18n'

const english = {
  openFirst: 'Open or create an article first.',
  noName: 'No name was typed, so nothing changed.',
  choosingFolder: 'Choosing a folder',
  noFolder: 'No folder was chosen.',
  readFiles: { one: 'Read {count} file from {folder}. Pick one in the Sources box to add it as a source.', other: 'Read {count} files from {folder}. Pick one in the Sources box to add it as a source.' },
  addingFile: 'Adding the file',
  noLongerUsed: '{name} is no longer used for checking claims.',
  readStored: 'I read the page and stored its text.',
  linkStored: 'Link stored. {reason}',
  pasteInstead: 'Paste the passage instead.',
  selectFirst: 'Select some text in the article first, then add it.',
  addingComment: 'Adding the comment',
  addingSource: 'Adding the source',
  openingVersion: 'Opening the version',
  versionShown: 'That version is shown in the main window. Switch back with “Current”.',
  versionCompared: 'That version is compared with the article as it is now in the main window.',
  readingStyle: 'Reading the style from the text',
  filledIn: 'Filled in: {fields}. Edit anything that is off.',
  styleNotRead: 'The style could not be read from the text: {reason}',
  nothingForStyle: 'I found nothing to add to the style.',
}
const t = messages('runtime.write-actions', english)

const openFirst = (): string => t('openFirst')
const noName = (): string => t('noName')

// ---- create and rename

export interface CreateArticlePorts {
  /** Runs `work` as a job with the given label (the article is made while the page says so). */
  run(label: string, work: () => Promise<void>, doneNote?: string): Promise<void>
  service: { create(title: string, markdown: string): Promise<string> }
  refreshList(): Promise<void>
  select(id: string): Promise<void>
}

/** A new article with a heading of its own name, opened. */
export const createArticleNamed = (p: CreateArticlePorts, name: string): Promise<void> =>
  p.run('Creating', async () => {
    const id = await p.service.create(name, `# ${name}\n\n`)
    await p.refreshList()
    await p.select(id)
  })

/** Asks for a name, then makes the article; an empty answer does nothing. */
export async function createArticleFlow(p: CreateArticlePorts & { askName(): Promise<string | undefined | null>; sayInChat?(text: string): void }): Promise<void> {
  const typed = await p.askName()
  const title = typed?.trim()
  // An empty OK is said; Cancel (no answer at all) stays quiet.
  if (!title) { if (typeof typed === 'string') p.sayInChat?.(noName()); return }
  await createArticleNamed(p, title)
}

export async function renameArticleFlow(p: {
  activeId: string | undefined
  sayInChat(text: string): void
  /** The open article's name, or its title, or nothing. */
  currentName(id: string): string
  askName(initial: string): Promise<string | undefined | null>
  run(label: string, work: () => Promise<void>, doneNote?: string): Promise<void>
  service: { rename(id: string, name: string): Promise<unknown> }
  refreshList(): Promise<void>
  /** Reads the open article again, so what the page takes from it (the name an export is filed under) is the new one. */
  reload(id: string): Promise<void>
}): Promise<void> {
  const id = p.activeId
  if (!id) { p.sayInChat(openFirst()); return }
  const typed = await p.askName(p.currentName(id))
  const name = typed?.trim()
  if (!name) { if (typeof typed === 'string') p.sayInChat(noName()); return }
  await p.run('Renaming', async () => { await p.service.rename(id, name); await p.reload(id); await p.refreshList() }, ' The article has its new name.')
}

// ---- folders and repositories

export interface FolderPick<R> { reader: R; files: string[] }

/** Asks the host for a folder, reads its file list and says how many files it holds. */
export function pickFolderFlow<R extends { name: string; files(): Promise<string[]> }>(p: {
  run(label: string, work: () => Promise<void>): Promise<void>
  pickFolder?: () => Promise<R | undefined>
  sayInChat(text: string): void
  setFolder(folder: FolderPick<R>): void
}): void {
  void p.run(t('choosingFolder'), async () => {
    const reader = await p.pickFolder?.()
    if (!reader) { p.sayInChat(t('noFolder')); return }
    const files = await reader.files()
    p.setFolder({ reader, files })
    p.sayInChat(t('readFiles', { count: files.length, folder: reader.name }))
  })
}

/** Adds a file of the chosen folder as a source and, when it was added, places it in the text. */
export function useFolderFileFlow<R>(p: {
  folder: FolderPick<R> | undefined
  change(label: string, work: (id: string) => Promise<void>): void
  service: { addFolderFile(id: string, reader: R, path: string, model: string): Promise<{ status: string; impacts: readonly unknown[]; sourceId?: string }> }
  autoModel(): string
  setNotice(text: string): void
  placeSource(sourceId: string, say: boolean): Promise<unknown>
}, path: string): void {
  const f = p.folder
  if (!f) return
  p.change(t('addingFile'), async (id) => {
    const r = await p.service.addFolderFile(id, f.reader, path, p.autoModel())
    const note = folderFileNotice(path, r)
    if (note) p.setNotice(note)
    if (r.status === 'added' && r.sourceId) await p.placeSource(r.sourceId, true)
  })
}

export function removeRepoFlow(p: { activeId: string | undefined; sayInChat(text: string): void; service: { detachRepo(id: string, name: string): unknown }; repoChanged(): void }, name: string): void {
  if (!p.activeId) { p.sayInChat(openFirst()); return }
  p.service.detachRepo(p.activeId, name)
  p.repoChanged()
  p.sayInChat(t('noLongerUsed', { name }))
}

// ---- sources under the text

export interface PlaceSourcePorts<S> {
  activeId: string | undefined
  /** The selected text, if any. */
  selection: S | null | undefined
  /** The model for the chat (links are proposed with it). */
  chatModel(): string
  setNotice(text: string): void
  service: {
    attachSourceToText(id: string, selection: S, sourceId: string): Promise<{ ok: true } | { ok: false; reason: string }>
    proposeLinksForSource(id: string, sourceId: string, model: string): Promise<{ status: string; added: readonly unknown[] }>
  }
}

/** A source is tied to the selected text when asked to and there is a selection; otherwise the claims it may bear on are proposed. */
export async function placeSourceFlow<S>(p: PlaceSourcePorts<S>, sourceId: string, attach: boolean): Promise<void> {
  if (!p.activeId) return
  if (attach && p.selection) {
    const r = await p.service.attachSourceToText(p.activeId, p.selection, sourceId)
    if (!r.ok) p.setNotice(r.reason)
  } else {
    const r = await p.service.proposeLinksForSource(p.activeId, sourceId, p.chatModel())
    p.setNotice(sourcePlacedNotice(r))
  }
}

/** Adds a source, reads it when it is a web page, and places it; says what the reading found. */
export async function addSourceAndPlaceFlow<S>(
  p: PlaceSourcePorts<S> & { service: { addSource(id: string, src: { kind: string; address?: string; passage?: string; note?: string }): Promise<string>; readSource(id: string, sourceId: string): Promise<{ status: string; reason?: string }> } },
  src: { kind: 'web' | 'upload' | 'code' | 'say_so'; address?: string; passage?: string; note?: string },
  attach: boolean,
): Promise<void> {
  if (!p.activeId) return
  const sid = await p.service.addSource(p.activeId, src)
  if (src.kind === 'web' || (src.kind === 'code' && src.address && (src.address.startsWith('http:') || src.address.startsWith('https:')))) {
    const read = await p.service.readSource(p.activeId, sid)
    if (read.status === 'read') p.setNotice(t('readStored'))
    else if (read.reason) p.setNotice(`${t('linkStored', { reason: read.reason })}${read.status === 'unreachable' ? ` ${t('pasteInstead')}` : ''}`)
  }
  await placeSourceFlow(p, sid, attach)
}

// ---- notes on the selection

export type ArticleNoteKind = 'comment' | 'source'

/** A comment on the selected text, or a source for it (a link, or the passage itself). */
export function addNoteFlow<S>(p: {
  selection: S | null | undefined
  sayInChat(text: string): void
  change(label: string, work: (id: string) => Promise<void>): void
  service: { addComment(id: string, selection: S, text: string): Promise<{ ok: true } | { ok: false; reason: string }> }
  setNotice(text: string): void
  looksLikeLink(text: string): boolean
  addSourceAndPlace(input: { kind: 'web'; address: string } | { kind: 'upload'; passage: string }, say: boolean): Promise<unknown>
}, kind: ArticleNoteKind, text: string): void {
  const selection = p.selection
  if (!selection) { p.sayInChat(t('selectFirst')); return }
  p.change(kind === 'comment' ? t('addingComment') : t('addingSource'), async (id) => {
    if (kind === 'comment') {
      const r = await p.service.addComment(id, selection, text)
      if (!r.ok) p.setNotice(r.reason)
    } else await p.addSourceAndPlace(p.looksLikeLink(text) ? { kind: 'web', address: text } : { kind: 'upload', passage: text }, true)
  })
}

// ---- versions and style

/** Opens a saved version in the main window, to view or to compare with the article as it is now. */
export function openVersionFlow(p: {
  activeId: string | undefined
  sayInChat(text: string): void
  run(label: string, work: () => Promise<void>): Promise<void>
  flushDraft(): Promise<void>
  service: { getVersion(id: string, index: number): Promise<{ markdown: string }>; compareWithCurrent(id: string, index: number): Promise<unknown> }
  show(viewing: { mode: 'view' | 'compare'; index: number; markdown: string; diff?: unknown }): void
  showHistory(): void
  /** On a narrow screen the text tab comes forward. */
  bringTextForward(): void
}, index: number, mode: 'view' | 'compare'): void {
  const id = p.activeId
  if (!id) { p.sayInChat(openFirst()); return }
  void p.run(t('openingVersion'), async () => {
    if (mode === 'compare') await p.flushDraft()
    const snap = await p.service.getVersion(id, index)
    p.show(mode === 'view' ? { mode, index, markdown: snap.markdown } : { mode, index, markdown: snap.markdown, diff: await p.service.compareWithCurrent(id, index) })
    p.showHistory()
    p.bringTextForward()
    p.sayInChat(mode === 'view' ? t('versionShown') : t('versionCompared'))
  })
}

/** Reads the style from the text, filling only the empty lines, and says what was filled. */
export function deriveStyleFlow<B>(p: {
  activeId: string | undefined
  sayInChat(text: string): void
  run(label: string, work: (step: (text: string, stage?: number) => void) => Promise<void>, kind: string): Promise<void>
  flushDraft(): Promise<void>
  service: { deriveStyleFromText(id: string, model: string): Promise<{ filled: readonly string[]; reason?: string }>; get(id: string): Promise<B> }
  autoModel(): string
  setStyleReading(r: { id: string; state: 'failed' | 'idle'; error?: string }): void
  setBundle(b: B): void
  setNotice(text: string): void
}): void {
  const id = p.activeId
  if (!id) { p.sayInChat(openFirst()); return }
  void p.run(t('readingStyle'), async (step) => {
    await p.flushDraft()
    step('', 1)
    const r = await p.service.deriveStyleFromText(id, p.autoModel())
    p.setStyleReading({ id, state: r.reason ? 'failed' : 'idle', error: r.reason })
    p.setBundle(await p.service.get(id))
    p.setNotice(r.filled.length > 0 ? t('filledIn', { fields: r.filled.join(', ') }) : r.reason ? t('styleNotRead', { reason: r.reason }) : t('nothingForStyle'))
  }, 'style')
}

// ---- growing the selection

export interface GrowthEntry<R, U> { range: R; unit: U }
export type ExpandSelection<R, U> = (text: string, from: R, options?: { wholeArticle?: boolean }) => { range: R; unit: U } | undefined

/**
 * The next larger unit around the selection. `whole` when the whole article is already selected; otherwise the new range and unit, and the stack with
 * the old range pushed (so shrinking can go back).
 */
export function growSelectionStep<R, U>(expand: ExpandSelection<R, U>, text: string, now: R, stack: readonly GrowthEntry<R, U>[]): { whole: true } | { whole: false; range: R; unit: U; stack: GrowthEntry<R, U>[] } {
  const next = expand(text, now)
  if (!next) return { whole: true }
  return { whole: false, range: next.range, unit: next.unit, stack: [...stack, { range: now, unit: next.unit }] }
}

/** One step back: the range before the last growth and the unit then shown; with nothing to go back to, `back` is undefined and the caller collapses the selection. */
export function shrinkSelectionStep<R, U>(stack: readonly GrowthEntry<R, U>[]): { back: GrowthEntry<R, U> | undefined; stack: GrowthEntry<R, U>[]; unit: U | undefined } {
  const rest = stack.slice(0, -1)
  return { back: stack.at(-1), stack: rest, unit: rest.at(-1)?.unit }
}

/**
 * Double-click: the sentence, then each larger unit up to the one just below the whole article, then the sentence again. `pressedFrom` is the range
 * the selection had when the button went down; a click inside it grows it, a click outside starts again from the sentence under the pointer.
 * Nothing to select: no `range`, and the stack as it is now (cleared when the click was inside a selection that could not grow).
 */
export function doubleClickSelectionStep<U>(
  expand: ExpandSelection<{ start: number; end: number }, U>,
  text: string,
  at: number,
  pressedFrom: { start: number; end: number } | undefined,
  stack: readonly GrowthEntry<{ start: number; end: number }, U>[],
): { range: { start: number; end: number }; unit: U; stack: GrowthEntry<{ start: number; end: number }, U>[] } | { range?: undefined; stack: GrowthEntry<{ start: number; end: number }, U>[] } {
  const inside = pressedFrom !== undefined && at >= pressedFrom.start && at <= pressedFrom.end
  let from = inside ? pressedFrom : { start: at, end: at }
  let kept = [...stack]
  let next = expand(text, from, { wholeArticle: false })
  if (!next && inside) { from = { start: at, end: at }; next = expand(text, from, { wholeArticle: false }); kept = [] }
  if (!next) return { stack: kept }
  if (!inside) kept = []
  return { range: next.range, unit: next.unit, stack: [...kept, { range: from, unit: next.unit }] }
}
