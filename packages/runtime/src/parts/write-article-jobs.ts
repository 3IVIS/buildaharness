// The article jobs the Write chat starts, over ports: verify the claims, check the claims, fill in the style and links from the text, publish and
// export. The screen holds the state and the JSX and passes its setters and the article service as ports; the order of the calls, what is said
// when and what a stop or a failure does are decided here. Shared part (parts.write_article_jobs).
import { exportDocument, type DocumentFormat } from './document-export'
import type { ResultLine } from './work-progress'
import { checkResultText, exportedVersionNotice, exportFileName, prepareSummary, publishNotice, stoppedEarlyNote } from './write-job-wording'
import { messages } from '../i18n'

const english = {
  openFirst: 'Open or create an article first.',
  verifyRepo: 'Verify the claims against the repository',
  verifyWeb: 'Search the web for sources and verify the claims',
  verifyingWith: 'Verifying with {model}',
  lookup: '{step} (lookup {n})',
  checkNotFinished: 'The check could not finish',
  findClaims: 'Find the factual claims and check them against their sources',
  checkingWith: 'Checking with {model}',
  fillStyle: 'Fill in the style and links from the article',
  fillingStyle: 'Filling in the style and links',
  couldNotDo: 'I could not do that',
  exporting: 'Exporting the article',
  exportCancelled: 'The export was cancelled, so no file was saved.',
  savedAs: 'The article was saved as {file}.',
  exportedAs: 'The article was exported as {file}. Your browser has put it in your downloads.',
}
const t = messages('runtime.write-jobs', english)

/** What a job's work reports with: the step (throws on a stop), the same without the throw, a finished piece, and a stop test. */
export interface ArticleJobStep {
  (text: string, stage?: number, count?: readonly [number, number]): void
  quiet(text: string, stage?: number, count?: readonly [number, number]): void
  note(line: ResultLine): void
  stopped(): boolean
}

/** What every job needs of the screen. */
export interface ArticleJobScreen<B> {
  /** The open article, if there is one. */
  activeId: string | undefined
  /** The model chosen next to the chat. */
  chatModel(): string
  trace(from: 'you' | 'aielia', text: string): void
  sayInChat(text: string): void
  addLine(line: { from: 'aielia'; text: string; model: string }): void
  /** Runs `work` as a job that leaves a trace in the chat. */
  chatRun(label: string, work: (step: ArticleJobStep) => Promise<void>, kind: string): Promise<void>
  setBundle(bundle: B): void
  failureText(what: string, e: unknown): string
  isStopped(e: unknown): boolean
  modelLabel(model: string): string
}

const openFirst = (): string => t('openFirst')

// ---- verify the claims

export interface VerifyReportShape { stopped?: boolean; entries: readonly unknown[]; leftOver: number }

export interface VerifyChatPorts<B extends { meta: M }, M, R extends VerifyReportShape, S = unknown, E = unknown> extends ArticleJobScreen<B> {
  flushDraft(): Promise<void>
  service: {
    verifyClaims(id: string, o: { model: string; repoOnly: boolean; onStep: (st: S) => void; onProgress: (done: number, total: number) => void; onEntry: (e: E) => void; shouldStop: () => boolean }): Promise<R>
    get(id: string): Promise<B>
  }
  /** One step of the search, as words. */
  stepText(step: S): string
  /** One finished claim as a line under the bar. */
  entryLine(entry: E): ResultLine
  /** The report said in the chat. */
  reportText(report: R, meta: M): string
}

/** Verifies the claims (against the web, or only the attached repositories) with the chat's model and says what came of it. `said` is the writer's line (null: none). */
export function verifyFromChatFlow<B extends { meta: M }, M, R extends VerifyReportShape, S = unknown, E = unknown>(p: VerifyChatPorts<B, M, R, S, E>, repoOnly = false, said?: string | null): void {
  const used = p.chatModel()
  if (said !== null) p.trace('you', said ?? (repoOnly ? t('verifyRepo') : t('verifyWeb')))
  const id = p.activeId
  if (!id) { p.sayInChat(openFirst()); return }
  void p.chatRun(t('verifyingWith', { model: p.modelLabel(used) }), async (step) => {
    try {
      await p.flushDraft()
      step('', 1)
      let calls = 0
      let detail = ''
      let latest: readonly [number, number] | undefined
      const r = await p.service.verifyClaims(id, {
        model: used,
        repoOnly,
        onStep: (st) => { detail = t('lookup', { step: p.stepText(st), n: ++calls }); step.quiet(detail, 2, latest) },
        onProgress: (done, total) => { latest = [done, total]; step.quiet(detail, 2, latest) },
        onEntry: (e) => step.note(p.entryLine(e)),
        shouldStop: () => step.stopped(),
      })
      step.quiet('', 3)
      const fresh = await p.service.get(id)
      p.setBundle(fresh)
      const early = r.stopped ? stoppedEarlyNote(r.entries.length, r.leftOver) : ''
      p.addLine({ from: 'aielia', text: early + p.reportText(r.stopped ? { ...r, leftOver: 0 } : r, fresh.meta), model: used })
    } catch (e) {
      if (p.isStopped(e)) throw e
      p.trace('aielia', p.failureText(t('checkNotFinished'), e))
    }
  }, 'verify')
}

// ---- check the claims

export interface CheckOutcomeShape { changedSectionIds: readonly unknown[]; extraction?: { status: string }; resolution?: { flagged: readonly unknown[] } }

export interface CheckChatPorts<B, O extends CheckOutcomeShape> extends ArticleJobScreen<B> {
  /** Stops a pending autosave and gives the text in the box. */
  takeDraft(): string
  service: {
    updateText(id: string, text: string, o: { model: string }): Promise<O>
    analyze(id: string, model: string): Promise<O>
    get(id: string): Promise<B>
  }
  /** The source status of each factual claim of the article. */
  factualStatuses(bundle: B): string[]
}

/** Finds the factual claims and checks them against their sources with the chat's model; the result is said in the chat. */
export function checkFromChatFlow<B, O extends CheckOutcomeShape>(p: CheckChatPorts<B, O>, announce = true): void {
  const used = p.chatModel()
  if (announce) p.trace('you', t('findClaims'))
  const id = p.activeId
  if (!id) { p.sayInChat(openFirst()); return }
  void p.chatRun(t('checkingWith', { model: p.modelLabel(used) }), async (step) => {
    try {
      const o = await p.service.updateText(id, p.takeDraft(), { model: used })
      const full = o.changedSectionIds.length === 0 ? await p.service.analyze(id, used) : o
      step('', 1)
      const b = await p.service.get(id)
      p.setBundle(b)
      p.addLine({ from: 'aielia', text: checkResultText({ ran: Boolean(full.extraction && full.extraction.status !== 'not_extracted'), statuses: p.factualStatuses(b), flagged: full.resolution?.flagged.length ?? 0 }), model: used })
    } catch (e) {
      if (p.isStopped(e)) throw e
      p.trace('aielia', p.failureText(t('checkNotFinished'), e))
    }
  }, 'check')
}

// ---- style and links from the text

export interface PrepareMetaShape { brief?: Record<string, unknown>; links: readonly { kind: string }[] }

export interface PrepareTextPorts<B extends { meta: PrepareMetaShape }> {
  service: {
    get(id: string): Promise<B>
    deriveStyleFromText(id: string, model: string): Promise<{ filled: readonly string[]; reason?: string }>
    findDependencies(id: string, model: string): Promise<{ status: string; reason?: string; added: readonly unknown[] }>
  }
  setBundle(bundle: B): void
}

/** A first style sheet and the links between sections, drawn from the article's own text; says in one sentence what it found. */
export async function prepareFromText<B extends { meta: PrepareMetaShape }>(
  p: PrepareTextPorts<B>,
  id: string,
  model: string,
  step?: (text: string, stage?: number) => void,
  at = 1,
): Promise<string> {
  const before = await p.service.get(id)
  step?.('', at)
  const style = await p.service.deriveStyleFromText(id, model)
  step?.('', at + 1)
  const links = await p.service.findDependencies(id, model)
  p.setBundle(await p.service.get(id))
  const hadBrief = Object.values(before.meta.brief ?? {}).some((v) => typeof v === 'string' && v.trim())
  const hadLinks = before.meta.links.filter((x) => x.kind === 'rests_on' || x.kind === 'repeats').length
  return prepareSummary({ filled: style.filled, styleReason: style.reason, hadBrief, linksStatus: links.status, linksReason: links.reason, linksAdded: links.added.length, hadLinks })
}

export interface PrepareChatPorts<B extends { meta: PrepareMetaShape }> extends ArticleJobScreen<B>, PrepareTextPorts<B> {
  flushDraft(): Promise<void>
}

/** The same, started from the chat: runs on the chat's model and says the sentence in the chat. */
export function prepareFromChatFlow<B extends { meta: PrepareMetaShape }>(p: PrepareChatPorts<B>): void {
  const id = p.activeId
  if (!id) { p.sayInChat(openFirst()); return }
  const used = p.chatModel()
  p.trace('you', t('fillStyle'))
  void p.chatRun(t('fillingStyle'), async (step) => {
    try {
      await p.flushDraft()
      const text = await prepareFromText(p, id, used, step)
      p.addLine({ from: 'aielia', text, model: used })
    } catch (e) {
      if (p.isStopped(e)) throw e
      p.trace('aielia', p.failureText(t('couldNotDo'), e))
    }
  }, 'prepare')
}

// ---- publish and export

export interface PublishPorts<B> {
  activeId: string | undefined
  sayInChat(text: string): void
  /** Asks for a label; undefined or empty means none. */
  askLabel(): Promise<string | undefined | null>
  /** Runs `work` as a job with the given kind. */
  run(label: string, work: (step: (text: string, stage?: number) => void) => Promise<void>, kind: string): Promise<void>
  flushDraft(): Promise<void>
  /** Whether sources and the folder are read again before publishing (the writer's permission). */
  recheckBeforePublish(): boolean
  /** The folder attached to the article, if any. */
  folder(): unknown
  service: {
    recheckSources(id: string, model: string): Promise<{ changed: readonly unknown[]; unreachable: readonly unknown[] }>
    recheckFolder(id: string, folder: never, model: string): Promise<{ changed: readonly unknown[]; missing: readonly unknown[] }>
    publish(id: string, label: string | undefined): Promise<B>
  }
  autoModel(): string
  setBundle(bundle: B): void
  /** How many items are still open in the published version. */
  openItems(bundle: B): number
  setNotice(text: string): void
}

/** Publishes a frozen snapshot, after reading the sources and the folder again when the writer allows it. */
export async function publishFlow<B>(p: PublishPorts<B>): Promise<void> {
  const id = p.activeId
  if (!id) { p.sayInChat(openFirst()); return }
  const label = await p.askLabel()
  // Closing the question publishes nothing; an empty answer publishes without a label.
  if (typeof label !== 'string') return
  await p.run('Publishing', async (step) => {
    await p.flushDraft()
    step('', 1)
    const recheckOn = p.recheckBeforePublish()
    const recheck = recheckOn ? await p.service.recheckSources(id, p.autoModel()) : undefined
    const folder = p.folder()
    const folderReport = folder && recheckOn ? await p.service.recheckFolder(id, folder as never, p.autoModel()) : undefined
    step('', 2)
    const b = await p.service.publish(id, label?.trim() || undefined)
    p.setBundle(b)
    p.setNotice(publishNotice({ open: p.openItems(b), recheck: recheck ? { changed: recheck.changed.length, unreachable: recheck.unreachable.length } : undefined, folder: folderReport ? { changed: folderReport.changed.length, missing: folderReport.missing.length } : undefined }))
  }, 'publish')
}

export interface ExportPorts {
  activeId: string | undefined
  /** `backup` (the default) is the whole article folder, to open in Write again; the others are the text alone, for someone else. */
  format?: 'backup' | DocumentFormat
  /** Changes the text before it is put in a document (adding its sources, say). Not used for the backup. */
  prepare?(markdown: string, format: DocumentFormat): string
  sayInChat(text: string): void
  run(label: string, work: () => Promise<void>): Promise<void>
  /** Stores what is being typed, so the file holds the text as it is on screen. */
  flushDraft?(): Promise<void>
  service: { exportArticle(id: string): Promise<unknown>; get(id: string): Promise<{ markdown: string }> }
  /** The open article's name and title. */
  meta(): { name?: string; title?: string } | undefined
  /** A host's own way to save a file (a save dialog); `false` means the person cancelled. Absent: the page offers a download. */
  saveFile?: (name: string, data: string | Uint8Array) => Promise<void | boolean>
  download(name: string, data: string | Uint8Array, mime: string): void
  /** Run once the text has gone out (not for a backup, not when saving was cancelled): keeps a frozen version, say. */
  after?(): Promise<void>
}

/** Exports the article as a file: through the host's save when it has one, else as a download. */
export async function exportArticleFlow(p: ExportPorts): Promise<void> {
  const id = p.activeId
  if (!id) { p.sayInChat(openFirst()); return }
  const format = p.format ?? 'backup'
  await p.run(t('exporting'), async () => {
    await p.flushDraft?.()
    const file = format === 'backup'
      ? { name: exportFileName(p.meta()), mime: 'application/json', data: JSON.stringify(await p.service.exportArticle(id), null, 2) }
      : exportDocument(format, await p.service.get(id).then((a) => (p.prepare ? p.prepare(a.markdown, format) : a.markdown)), { name: p.meta()?.name, title: p.meta()?.title, generator: 'Aielia Write', aiGenerated: true })
    if (p.saveFile) {
      if ((await p.saveFile(file.name, file.data)) === false) {
        p.sayInChat(t('exportCancelled'))
        return
      }
      p.sayInChat(t('savedAs', { file: file.name }))
    } else {
      p.download(file.name, file.data, file.mime)
      p.sayInChat(t('exportedAs', { file: file.name }))
    }
    if (format !== 'backup') await p.after?.()
  })
}

export interface ExportedVersionPorts<B extends { markdown: string; snapshots: readonly { kind: string; markdown: string }[] }> extends Pick<PublishPorts<B>, 'folder' | 'autoModel' | 'setBundle' | 'openItems'> {
  /** Whether web sources and the folder are read again (the writer's permission). */
  recheck(): boolean
  service: PublishPorts<B>['service'] & { get(id: string): Promise<B> }
}

/**
 * What an export leaves behind: the sources are read again when the writer allows it, and the text that went out is kept as a frozen version
 * (once: exporting the same text in another format adds nothing). Returns the line to say, which may be empty.
 */
export async function keepExportedVersion<B extends { markdown: string; snapshots: readonly { kind: string; markdown: string }[] }>(p: ExportedVersionPorts<B>, id: string): Promise<string> {
  const on = p.recheck()
  const recheck = on ? await p.service.recheckSources(id, p.autoModel()) : undefined
  const folder = p.folder()
  const folderReport = folder && on ? await p.service.recheckFolder(id, folder as never, p.autoModel()) : undefined
  let bundle = await p.service.get(id)
  const last = [...bundle.snapshots].reverse().find((s) => s.kind === 'published')
  const kept = last?.markdown !== bundle.markdown
  if (kept) bundle = await p.service.publish(id, 'Exported')
  p.setBundle(bundle)
  return exportedVersionNotice({
    kept, open: p.openItems(bundle),
    recheck: recheck && { changed: recheck.changed.length, unreachable: recheck.unreachable.length },
    folder: folderReport && { changed: folderReport.changed.length, missing: folderReport.missing.length },
  })
}
