// The effect sequencing behind the Write screen's chat and file actions, over ports: a job's life (start, progress, held lines, usage, end), one chat
// message (read what it asks for, read pages it points to, then edit, draft, suggest or answer), resending the last message, checking a repository,
// dropped files, and importing an article or a page. The screen holds the state and the JSX and passes setters, refs and services as ports; the order
// of the calls, what each branch says and what is undone first are decided here. Methods in the port types are bivariant on purpose, so a service
// with wider parameter types fits.
import { TurnAbortedError } from '../stop'
import { chatModeOf, routeChatMode, type ChatOutcome } from './chat-mode'
import type { Job, JobContext, JobEvent, JobRunner } from './job'
import {
  articleNameFromFile, chatWorkKind, chatWorkLabel, draftResultText, editResultText, emptyFileLine, filesAddedText, jobEndLines, lastOwnMessageIndex,
  modelConversation, needsDraft, NOT_RECORDED_TAIL, NO_BEARING_MESSAGE, offeredFileLine, shouldShowHeldLines, spendDelta, suggestResultText, unreadableFileLine,
  unreadPagesNote, unsupportedFileLine, type JobSpendSnapshot, type EditPart,
} from './write-job-wording'
import { textFingerprint, usageText } from './write-view'
import { messages } from '../i18n'

const english = {
  stopped: 'Stopped. Your message was not answered and nothing was changed.',
  readingMessage: 'Reading your message',
  checkNotStarted: 'The check did not start',
  readingPages: 'Reading the pages you pointed to',
  newArticle: 'New article',
  modelFailed: 'The model call failed',
  putBackQuestion: 'You have changed the article since that reply. Put it back as it was before the reply anyway? What you have now is saved in History first. Choose Cancel to send the message again without putting it back.',
  putItBack: 'Put it back',
  verifyAgainst: 'Verify the claims against {address}',
  verifyAttached: 'Verify the claims against the attached repositories',
  openThenRepo: 'Open or create an article first, then choose the repository.',
  typeAddress: 'Type a GitHub address like github.com/owner/repo, or choose a folder.',
  listingRepo: 'Listing the repository',
  listing: 'Listing {name}',
  couldNotList: 'I could not list {name}: {reason}',
  verifyFolder: 'Verify the claims against a folder on this computer',
  openThenFolder: 'Open or create an article first, then choose the folder.',
  noFolderNothing: 'No folder was chosen, so nothing was checked.',
  listingFolder: 'Listing the folder',
  folderNotUsed: 'I could not use that folder: {reason}',
  addingFiles: 'Adding the files',
  addedAsCode: '{name}: added as code.',
  added: '{name}: added.',
  copyOfFile: 'This is a copy of the file. Editing it does not change the original.',
  notExported: 'That file is not an exported article.',
  fileCut: 'The file is too long, so only the first {count} characters were brought in. The rest is not in the article.',
  pageCut: 'The page is too long, so only the first {count} characters were brought in. The rest is not in the article.',
  copyOfPage: 'This is a copy of the page as it reads now. Editing it does not change the original, and the page is kept as a source.',
}
const t = messages('runtime.write-turn', english)

const isStopped = (e: unknown): boolean => e instanceof Error && e.name === 'TurnAbortedError'

// ---- a job's life

/** Where the lines of a job that may not call the model are held until it is known whether it did. */
export interface JobTrace<L> { mode: 'chat' | 'held'; held: L[] }

export interface RunJobPorts<K extends string, S, L> {
  jobs: JobRunner
  spend: { snapshot(): JobSpendSnapshot }
  /** The number of the last line said in the chat. */
  lastLineId(): number
  traceHolder: { get(): JobTrace<L> | null; set(v: JobTrace<L> | null): void }
  /** Whether a job of this kind calls the model (its lines go to the chat at once). */
  callsModel(kind: K): boolean
  changesText(kind: K): boolean
  trace(from: 'you' | 'aielia', text: string): void
  sayInChat(text: string): void
  makeStep(ctx: JobContext): S
  /** The kind of job usually takes this long for this writer, said as text, or nothing. */
  usually(kind: K): Promise<string | undefined>
  begin(info: { kind: K; label: string; startedAt: number }): void
  setUsually(startedAt: number, text: string): void
  onEvent(e: JobEvent): void
  recorded(): void
  /** The text is kept as it is now, so a change made by the job is lit afterwards. */
  markTextBefore(): void
  clearTextMark(): void
  setRunning(job: Job<void> | null): void
  running(): Job<void> | null
  reloadActive(): Promise<void>
  showHeld(lines: L[]): void
  attachUsage(mark: number, usage: string): void
  end(): void
  finishProgress(startedAt: number): void
  clearProgress(startedAt: number | null): void
  now?(): number
  later?(fn: () => void, ms: number): void
}

/** Every action is a short conversation in the chat: the writer's action as a line, the progress while it runs, then what came of it. */
export async function runWriteJob<K extends string, S, L>(
  p: RunJobPorts<K, S, L>,
  label: string,
  work: (step: S) => Promise<void>,
  o: { announce?: boolean; doneNote?: string; kind?: K; saysDone?: boolean; /** True when a model call was tried and failed: with nothing to count, no usage line is written. */ callFailed?: () => boolean } = {},
): Promise<void> {
  const announce = o.announce ?? true
  const kind = (o.kind ?? 'other') as K
  const now = p.now ?? Date.now
  const later = p.later ?? ((fn, ms) => { setTimeout(fn, ms) })
  p.traceHolder.set({ mode: p.callsModel(kind) ? 'chat' : 'held', held: [] })
  if (announce) p.trace('you', label)
  const mark = p.lastLineId()
  const before = p.spend.snapshot()
  const started = now()
  p.begin({ kind, label, startedAt: started })
  void p.usually(kind).then((u) => { if (u) p.setUsually(started, u) }, () => undefined)
  if (p.changesText(kind)) p.markTextBefore()
  void p.jobs.clearInterrupted()
  const running = p.jobs.start(kind, (ctx) => work(p.makeStep(ctx)), { label, onHardStop: 'wait' })
  p.setRunning(running)
  running.subscribe((e) => p.onEvent(e))
  void running.recorded.then(() => p.recorded())
  const result = await running.done
  try {
    const end = jobEndLines({ status: result.status, label, doneNote: o.doneNote ?? '', saysDone: o.saysDone ?? true, quiet: p.lastLineId() === mark, stopRequested: result.status === 'done' ? result.stopRequested : undefined, error: result.status === 'failed' ? result.error : undefined })
    for (const line of end.lines) p.sayInChat(line)
    if (end.reload) { try { await p.reloadActive() } catch { /* the page keeps what it shows */ } }
  } finally {
    const after = p.spend.snapshot()
    const job = p.traceHolder.get()
    p.traceHolder.set(null)
    if (job && shouldShowHeldLines(job.mode, before.calls, after.calls)) p.showHeld(job.held)
    const used = spendDelta(before, after)
    // A refused call is not counted, and "no model call" under its error would be wrong.
    if (!(used.calls === 0 && o.callFailed?.())) p.attachUsage(mark, usageText(now() - started, used))
    if (p.running() === running) p.setRunning(null)
    p.end()
    if (result.status === 'done') {
      p.finishProgress(started)
      later(() => p.clearProgress(started), 700)
    } else p.clearProgress(null)
    later(() => p.clearTextMark(), 800)
  }
}

// ---- one chat message

export interface TurnStep {
  (text: string, stage?: number, count?: readonly [number, number]): void
  quiet(text: string, stage?: number, count?: readonly [number, number]): void
  readonly signal: AbortSignal
}

export interface TurnLine { from: 'you' | 'aielia'; text: string; model?: string; session?: boolean; undo?: { articleId: string; label: string; after: string } }
export interface TurnBundle { markdown: string; meta: { suggestions: readonly { id: string }[] } }
export interface ChatDraftOutcome<C> { status: string; name?: string; reason?: string; change?: C; savedAs?: string }
export interface EditOutcome<C> extends EditPart { change?: C; savedAs?: string }
export type ChatHistory = readonly { from: 'you' | 'aielia'; text: string }[]
export type WriterReading = { intent: 'edit' | 'rewrite' | 'suggest' | 'check' | 'verify' | 'answer'; links: string[]; scope: 'outline' | 'text' | 'both' }

export interface ChatTurnService<B extends TurnBundle, D extends ChatDraftOutcome<C>, E extends EditOutcome<C>, O extends EditOutcome<C>, ST extends string, C> {
  updateText(id: string, text: string, o: { analyze: false }): Promise<unknown>
  create(name: string, text: string): Promise<string>
  get(id: string): Promise<B>
  draftFromChat(id: string, ask: string, said: string, fresh: boolean, signal: AbortSignal | undefined, onText: (text: string) => void, stage: (stage: ST, detail?: string) => void, rewriting: boolean, history: ChatHistory): Promise<D>
  editFromChat(id: string, ask: string, said: string, signal: AbortSignal | undefined, stage: (stage: ST, detail?: string) => void, history: ChatHistory): Promise<E>
  editOutlineFromChat(id: string, ask: string, said: string, signal: AbortSignal | undefined, stage: (stage: ST, detail?: string) => void, history: ChatHistory): Promise<O>
  suggest(id: string, ask: string, said: string, o: { history: ChatHistory }, signal?: AbortSignal): Promise<{ status: string; added: readonly string[] }>
}

export interface ChatTurnModels {
  intent(message: string, context: { articleHasText: boolean; lastReply?: string }, live?: { signal?: AbortSignal }): Promise<WriterReading>
  readReferences(urls: string[]): Promise<{ block: string; failed: { url: string; reason: string }[] }>
  chat(message: string, activeArticleId: string | undefined, live?: { onToken?: (token: string) => void; signal?: AbortSignal }): Promise<{ reply: string; model: string; stopped?: boolean; failed?: boolean }>
  record(message: string, activeArticleId: string | undefined, live?: { signal?: AbortSignal }): Promise<{ model: string; recorded: boolean; stopped?: boolean }>
  readonly canSearch: boolean
  readonly backend?: string
}

export interface ChatTurnPorts<B extends TurnBundle, D extends ChatDraftOutcome<C>, E extends EditOutcome<C>, O extends EditOutcome<C>, ST extends string, C> {
  service: ChatTurnService<B, D, E, O, ST, C>
  services: ChatTurnModels
  addLine(line: TurnLine): void
  sayInChat(text: string): void
  setChatInput(text: string): void
  /** Told that the turn's model call failed, so no "no model call" line is put under the error. */
  noteCallFailed?(): void
  chatRun(label: string, work: (step: TurnStep) => Promise<void>, kind: string, saysDone?: boolean): Promise<void>
  flushDraft(): Promise<void>
  checkFromChat(announce: boolean): void
  verifyFromChat(repoOnly: boolean, said: string | null): void
  refreshList(): Promise<void>
  select(id: string): Promise<void>
  reload(id: string): Promise<void>
  setBundle(b: B): void
  /** The article is shown as it is now: no earlier version open, History closed, the version list refreshed. */
  showCurrent(): void
  streamInto(): { push: (token: string) => void; end: () => void }
  typeInto(): { push: (text: string) => void; end: () => void }
  describeChange(c: C): string
  summarizeChange(before: string, after: string): C
  failureText(what: string, err: unknown): string
}

/** What the screen shows when a message is sent: the text, the box, the chat so far, the mode, the open view and the article. */
export interface ChatTurnState {
  draft: string
  chatInput: string
  chat: readonly { from: string; text: string; record?: boolean }[]
  mode: 'answer' | 'suggest' | 'edit' | 'auto'
  view: 'text' | 'outline'
  activeId: string | undefined
}

export interface ChatTurnInput { override?: string; mode?: 'answer' | 'suggest' | 'edit' | 'auto'; base?: ChatTurnState['chat']; textNow?: string; nameOpen: string; nameClose: string }

export const STOPPED_BEFORE_CHANGE = 'Stopped. Your message was not answered and nothing was changed.'
const stoppedBeforeChange = (): string => t('stopped')

/** Write stores Change as `edit`. */
const WRITE_MODE_VALUES = { change: 'edit' } as const
const OUTCOME_OF_INTENT: Record<WriterReading['intent'], ChatOutcome> = { edit: 'apply', rewrite: 'draft', suggest: 'propose', check: 'review', verify: 'review', answer: 'answer' }

/** One chat message, the same path whether typed or composed by the Adjust control. `mode` overrides the chat's mode for this message. */
export async function sendChatTurn<B extends TurnBundle, D extends ChatDraftOutcome<C>, E extends EditOutcome<C>, O extends EditOutcome<C>, ST extends string, C>(
  p: ChatTurnPorts<B, D, E, O, ST, C>,
  s: ChatTurnState,
  i: ChatTurnInput,
): Promise<void> {
  const { service, services, activeId } = { service: p.service, services: p.services, activeId: s.activeId }
  // The article text the page shows; a resend that has just put an earlier version back passes that text, as the page has not yet drawn it.
  const draft = i.textNow ?? s.draft
  const text = (i.override ?? s.chatInput).trim()
  if (!text) return
  if (i.override === undefined) p.setChatInput('')
  p.addLine({ from: 'you', text })
  let how: 'edit' | 'suggest' | 'answer'
  // The model read the message as a wish to reshape the whole article, which line edits cannot do: the text is written again from the old one.
  let rewriting = false
  // Pages the message points to; an answer reads them with its own tools, a change gets their text in its instruction.
  let links: string[] = []
  const asked = i.mode ?? s.mode
  // What the change is to: the headings, the wording or both. In Auto the model says so from the message; otherwise it is the view the writer has open.
  let scope: 'outline' | 'text' | 'both' = s.view === 'outline' ? 'outline' : 'text'
  // The conversation as it stood before this message (a resend passes it without the message it replaces).
  const before = i.base ?? s.chat
  const { history, lastReply } = modelConversation(before, i.nameOpen, i.nameClose) as { history: ChatHistory; lastReply: string | undefined }
  // In Auto the model reads the message (and what Aielia last said) to tell an edit from a question; a forced mode makes no call.
  let readStopped = false
  const route = await routeChatMode<WriterReading>({
    mode: chatModeOf(asked, WRITE_MODE_VALUES) ?? 'answer',
    read: async () => {
      let read: WriterReading | undefined
      await p.chatRun(t('readingMessage'), async (step) => {
        try {
          const got = await services.intent(text, { articleHasText: !!(activeId && draft.trim()), lastReply }, { signal: step.signal })
          if (!step.signal.aborted) read = got
        } finally { readStopped = step.signal.aborted }
      }, 'other', false)
      // No reading at all means the job was stopped or failed (the reader itself answers `answer` when the model fails): the message goes nowhere.
      return read ?? null
    },
    outcomeOf: (r) => OUTCOME_OF_INTENT[r.intent],
  })
  if (!route) {
    // Stopped while the message was being read: the writer's line is in the chat, so the chat says it got no further.
    if (readStopped) p.addLine({ from: 'aielia', text: stoppedBeforeChange() })
    return
  }
  const { outcome, reading } = route
  if (outcome === 'review') {
    // A request to look for sources on the web for the claims is the menu's search-and-verify.
    if (reading?.intent === 'verify') {
      if (!services.canSearch) { p.sayInChat(NO_BEARING_MESSAGE); return }
      void p.flushDraft().then(() => p.verifyFromChat(false, null), (e) => p.addLine({ from: 'aielia', text: p.failureText(t('checkNotStarted'), e) }))
      return
    }
    // A request to check the whole article's claims is the check itself, not a talk about it.
    void p.flushDraft().then(() => p.checkFromChat(false), (e) => p.addLine({ from: 'aielia', text: p.failureText(t('checkNotStarted'), e) }))
    return
  }
  rewriting = outcome === 'draft'
  how = outcome === 'apply' || outcome === 'draft' ? 'edit' : outcome === 'propose' ? 'suggest' : 'answer'
  if (reading) {
    scope = reading.scope
    links = how === 'answer' ? [] : reading.links
  }
  const wantEdits = how === 'suggest'
  let ask = text
  let refNote = ''
  if (links.length > 0) {
    // Its own status line, so the writer sees the pages being read and not only the change that follows.
    let stopped = true
    await p.chatRun(t('readingPages'), async (step) => {
      try {
        const refs = await services.readReferences(links)
        ask = text + refs.block
        refNote = unreadPagesNote(refs.failed)
      } finally { stopped = step.signal.aborted }
    }, 'other', false)
    // Stopped while the pages were read: the change that would follow is a job of its own, so it must not be started.
    if (stopped) { p.addLine({ from: 'aielia', text: stoppedBeforeChange() }); return }
  }
  const drafting = needsDraft(how, scope, Boolean(activeId), Boolean(draft.trim()), rewriting)
  const kind = chatWorkKind(how, drafting)
  await p.chatRun(chatWorkLabel(how), async (step) => {
    // The words of a plain answer appear as they are written; an edit or a suggestion shows its steps instead, since the reply is not what is shown.
    const live = kind === 'answer' ? p.streamInto() : undefined
    const talk = async (id: string | undefined): Promise<{ reply: string; model: string }> => {
      const r = await services.chat(text, id, { signal: step.signal, onToken: live?.push })
      live?.end()
      if (r.stopped) throw new TurnAbortedError()
      if (r.failed) p.noteCallFailed?.()
      return r
    }
    // An edit, a draft or suggestions need only what the writer said kept in the article's record (one call), not a written reply (the rest of a turn).
    const noteIt = async (id: string | undefined): Promise<{ model: string; tail: string }> => {
      const r = await services.record(text, id, { signal: step.signal })
      if (r.stopped) throw new TurnAbortedError()
      return { model: r.model, tail: r.recorded ? '' : NOT_RECORDED_TAIL }
    }
    try {
      step('', 0)
      if (activeId) await service.updateText(activeId, draft, { analyze: false })
      step('', 1)
      if (how === 'edit' && (activeId || scope !== 'outline')) {
        // The writer's words are recorded as in any chat turn. Then the version is saved, the edit is made, and the edited article is what is shown.
        // With no article open, the chat makes one first; it is named from the draft below.
        const fresh = !activeId
        let id = activeId
        if (!id) {
          id = await service.create(t('newArticle'), '')
          await p.refreshList()
          await p.select(id)
        }
        const { model: said, tail } = await noteIt(id)
        step('', 2)
        // After the version is saved, the service says when it is asking the model and when it is applying the result.
        const chatStage = (stage: ST, detail?: string): void => step.quiet(detail ?? '', stage === 'asking' ? 3 : 4)
        const outline = scope === 'outline'
        if (!outline && (fresh || !draft.trim() || rewriting)) {
          // An empty article has no text to quote, so the chat writes the first draft instead of editing.
          // The draft is typed into the article as the model writes it; if it ends any other way than a finished draft, the stored text comes back below.
          const typed = p.typeInto()
          let d: D
          try { d = await service.draftFromChat(id, ask, said, fresh, step.signal, typed.push, chatStage, rewriting, history) } catch (e) { typed.end(); await p.reload(id); throw e } finally { typed.end() }
          await p.reload(id)
          p.showCurrent()
          void p.refreshList()
          p.addLine({ from: 'aielia', text: draftResultText(d, rewriting, d.change ? p.describeChange(d.change) : '') + tail + refNote, model: said, ...(d.status === 'drafted' ? { undo: { articleId: id, label: d.savedAs as string, after: textFingerprint((await service.get(id)).markdown) } } : {}) })
          return
        }
        // A request for both is done in two steps: the headings first, then the wording on the article as it now stands.
        const startText = scope === 'both' ? (await service.get(id)).markdown : ''
        const r = scope === 'text' ? await service.editFromChat(id, ask, said, step.signal, chatStage, history) : await service.editOutlineFromChat(id, ask, said, step.signal, chatStage, history)
        const second = scope === 'both' && r.status !== 'failed' ? await service.editFromChat(id, ask, said, step.signal, chatStage, history) : undefined
        const both = second ? p.summarizeChange(startText, (await service.get(id)).markdown) : undefined
        await p.reload(id)
        p.showCurrent()
        void p.refreshList()
        // One short line: the article shows the change, and History holds the earlier version.
        const wording = (c: C | undefined): string => (c ? p.describeChange(c) : '')
        const body = editResultText({ outline, first: r, second, firstChange: wording(r.change), bothChange: wording(both) })
        const changed = r.status === 'applied' || second?.status === 'applied'
        p.addLine({ from: 'aielia', text: body + tail + refNote, model: said, ...(changed && r.savedAs !== undefined ? { undo: { articleId: id, label: r.savedAs, after: textFingerprint((await service.get(id)).markdown) } } : {}) })
      } else if (wantEdits && activeId) {
        // Record what the writer said (comments, corrections) the same way a chat turn does, then turn the request into suggestions.
        const { model: said, tail } = await noteIt(activeId)
        step('', 2)
        const r = await service.suggest(activeId, ask, said, { history }, step.signal)
        const now = await service.get(activeId)
        p.setBundle(now)
        const added = now.meta.suggestions.filter((x) => r.added.includes(x.id))
        p.addLine({ from: 'aielia', text: suggestResultText(r.status === 'failed', added.length) + tail + refNote, model: said })
      } else {
        const { reply, model: said } = await talk(activeId)
        if (activeId) p.setBundle(await service.get(activeId))
        p.addLine({ from: 'aielia', text: reply, model: said, session: true })
      }
    } catch (e) {
      if (isStopped(e)) throw e
      p.noteCallFailed?.()
      p.addLine({ from: 'aielia', text: p.failureText(t('modelFailed'), e) })
    }
  }, kind)
}

// ---- sending the last message again

export interface ResendLine { from: string; text: string; record?: boolean; undo?: { articleId: string; label: string; after: string }; session?: boolean }
export interface ResendPorts<L extends ResendLine = ResendLine> {
  chat: readonly L[]
  busy: boolean
  activeId: string | undefined
  service: {
    get(id: string): Promise<{ markdown: string }>
    history(id: string): Promise<readonly { label?: string; index: number }[]>
    restore(id: string, index: number): Promise<{ markdown: string }>
  }
  confirm(message: string, o: { yes: string }): Promise<boolean>
  reload(id: string): Promise<void>
  refreshList(): Promise<void>
  bumpVersions(): void
  undoLastTurn(): Promise<void>
  setChat(kept: L[]): void
  send(text: string, kept: L[], restored: string | undefined): Promise<void>
}

/**
 * Sends the last message again, as if it had not been sent: it and everything after it leave the chat, and when a reply came from the conversation
 * with the assistant the last exchange leaves what the assistant remembers too. A change the old reply made to the article is undone first (the version
 * saved before it comes back; the present text is kept in History).
 */
export async function resendLastTurn<L extends ResendLine>(p: ResendPorts<L>): Promise<void> {
  const at = lastOwnMessageIndex(p.chat)
  if (at < 0 || p.busy) return
  const kept = p.chat.slice(0, at)
  const text = p.chat[at].text
  // A reply that changed the article: put it back as it was before that reply, unless the writer has changed it since.
  const undo = p.chat.slice(at).find((l) => l.undo)?.undo
  let restored: string | undefined
  if (undo) {
    try {
      const now = await p.service.get(undo.articleId)
      const mine = textFingerprint(now.markdown) === undo.after
      if (mine || (await p.confirm(t('putBackQuestion'), { yes: t('putItBack') }))) {
        const row = (await p.service.history(undo.articleId)).filter((v) => v.label === undo.label).at(-1)
        if (row) { const back = await p.service.restore(undo.articleId, row.index); if (undo.articleId === p.activeId) { await p.reload(undo.articleId); restored = back.markdown }; void p.refreshList(); p.bumpVersions() }
      }
    } catch { /* the message is sent again either way */ }
  }
  if (p.chat.slice(at).some((l) => l.session)) { try { await p.undoLastTurn() } catch { /* the chat is cleared either way */ } }
  p.setChat(kept)
  await p.send(text, kept, restored)
}

// ---- a repository for the claims

export interface RepoCheckPorts<Spec, Reader> {
  trace(from: 'you' | 'aielia', text: string): void
  sayInChat(text: string): void
  activeId: string | undefined
  attachedRepoCount(id: string): number
  parseAddress(typed: string): Spec | undefined
  /** Opens the repository and lists it once (so a wrong or private address is told at once). */
  openRepo(spec: Spec): Promise<Reader & { files(): Promise<unknown> }>
  pickFolder?: () => Promise<(Reader & { files(): Promise<unknown> }) | undefined>
  attach(id: string, reader: Reader): void
  repoChanged(): void
  showListing(busy: string, label: string): void
  hideListing(): void
  clearNotice(): void
  verify(): void
}

/**
 * The repository action of the chat menu. A typed GitHub address is listed once now and attached; with nothing typed, the repositories already
 * attached are used. Then the claims are checked against them, and only them.
 */
export function verifyInRepoFlow<Spec, Reader>(p: RepoCheckPorts<Spec, Reader>, address: string): void {
  const say = (text: string): void => p.trace('aielia', text)
  p.trace('you', address.trim() ? t('verifyAgainst', { address: address.trim() }) : t('verifyAttached'))
  if (!p.activeId) { say(t('openThenRepo')); return }
  const id = p.activeId
  const typed = address.trim()
  if (!typed && p.attachedRepoCount(id) === 0) { say(t('typeAddress')); return }
  const spec = typed ? p.parseAddress(typed) : undefined
  if (typed && !spec) { say(`"${typed}" is not a GitHub address I can read. Use something like github.com/owner/repo.`); return }
  void (async () => {
    if (spec) {
      let listed = false
      p.showListing(t('listingRepo'), t('listing', { name: typed }))
      p.clearNotice()
      try {
        const reader = await p.openRepo(spec)
        await reader.files()
        p.attach(id, reader)
        p.repoChanged()
        listed = true
      } catch (e) {
        say(t('couldNotList', { name: typed, reason: e instanceof Error ? e.message : String(e) }))
      } finally {
        p.hideListing()
      }
      if (!listed) return
    }
    p.verify()
  })()
}

/** Chooses a repository folder on this computer, attaches it and checks the claims against it. */
export function pickRepoFolderFlow<Spec, Reader>(p: RepoCheckPorts<Spec, Reader>): void {
  p.trace('you', t('verifyFolder'))
  if (!p.activeId) { p.sayInChat(t('openThenFolder')); return }
  const id = p.activeId
  void (async () => {
    try {
      const reader = await p.pickFolder?.()
      if (!reader) { p.sayInChat(t('noFolderNothing')); return }
      p.showListing(t('listingFolder'), t('listingFolder'))
      await reader.files()
      p.attach(id, reader)
      p.repoChanged()
    } catch (e) {
      p.trace('aielia', t('folderNotUsed', { reason: e instanceof Error ? e.message : String(e) }))
      return
    } finally {
      p.hideListing()
    }
    p.verify()
  })()
}

// ---- dropped files

export interface DropPorts<F extends { name: string }, K extends string> {
  activeId: string | undefined
  /** Files dropped with no article open wait here until one is open. */
  parkDrop(files: F[], say: boolean): void
  /** Makes an article named `name` and opens it (a visible job). */
  createArticle(name: string): void
  /** Runs a change to the article that starts from the saved text. */
  change(label: string, work: (id: string, step: (text: string, stage?: number) => void) => Promise<void>, kind: string): void
  kindForFile(f: F): K | undefined
  readText(f: F): Promise<string>
  offerFileVersion(id: string, name: string, text: string): Promise<{ status: string; impacts: readonly unknown[] }>
  addSourceAndPlace(src: { kind: K; address: string; passage: string }, attach: boolean): Promise<unknown>
  addLine(line: TurnLine): void
  setNotice(text: string): void
  /** The model named under the line the chat says after files were added. */
  chatModel: string
}

/** Files dropped on the page: with no article open the article is made first, named after the first file, and the files are added once it is open. */
export function dropFilesFlow<F extends { name: string }, K extends string>(p: DropPorts<F, K>, files: F[], attach: boolean, say = false): void {
  if (!p.activeId) {
    if (files.length === 0) return
    p.parkDrop(files, say)
    p.createArticle(articleNameFromFile(files[0].name))
    return
  }
  const id = p.activeId
  p.change(t('addingFiles'), async (_id, step) => {
    const lines: string[] = []
    for (const f of files) {
      step(`${f.name}`, 1)
      const kind = p.kindForFile(f)
      if (!kind) { lines.push(unsupportedFileLine(f.name)); continue }
      let text: string
      try { text = await p.readText(f) } catch (e) { lines.push(unreadableFileLine(f.name, e instanceof Error ? e.message : String(e))); continue }
      if (!text.trim()) { lines.push(emptyFileLine(f.name)); continue }
      step(f.name, 2)
      const again = await p.offerFileVersion(id, f.name, text)
      if (again.status !== 'no_match') {
        lines.push(offeredFileLine(f.name, again.status, again.impacts.length))
        continue
      }
      await p.addSourceAndPlace({ kind, address: f.name, passage: text }, attach)
      lines.push(kind === 'code' ? t('addedAsCode', { name: f.name }) : t('added', { name: f.name }))
    }
    if (say) p.addLine({ from: 'aielia', text: filesAddedText(lines, files.length), model: p.chatModel })
    else p.setNotice(lines.join(' '))
  }, 'files')
}

// ---- bringing an article or a page in

export interface ImportPorts {
  service: {
    importTextFile(name: string, text: string): Promise<{ ok: true; id: string; cutAt?: number } | { ok: false; reason: string }>
    importArticle(folder: Record<string, string>): Promise<{ ok: true; id: string } | { ok: false; reason: string }>
    importPage(address: string): Promise<{ ok: true; id: string; cutAt?: number } | { ok: false; reason: string }>
  }
  refreshList(): Promise<void>
  select(id: string): Promise<void>
  setNotice(text: string): void
  /** Fills in the style and links from the text and says in one sentence what it found. */
  prepareFromText(id: string, step: (text: string, stage?: number) => void, at: number): Promise<string>
}

/** The work of an import: an exported article (a folder as JSON) is opened as it was; any other file is a copy, prepared from its text. */
export async function importArticleWork(p: ImportPorts, file: { name: string; text(): Promise<string> }, step: (text: string, stage?: number) => void): Promise<void> {
  if (!file.name.toLowerCase().endsWith('.json')) {
    const r = await p.service.importTextFile(file.name, await file.text())
    if (!r.ok) throw new Error(r.reason)
    step('', 1)
    await p.refreshList()
    await p.select(r.id)
    p.setNotice(`${t('copyOfFile')} ${cutLine(r, 'file')}${await p.prepareFromText(r.id, step, 2)}`)
    return
  }
  let folder: Record<string, string>
  try { folder = JSON.parse(await file.text()) as Record<string, string> } catch { throw new Error(t('notExported')) }
  if (typeof folder !== 'object' || folder === null || typeof folder['article.md'] !== 'string') throw new Error(t('notExported'))
  step('', 1)
  const r = await p.service.importArticle(folder)
  if (!r.ok) throw new Error(r.reason)
  await p.refreshList()
  await p.select(r.id)
}

/** Said when only the start of a long file or page was brought in, so the rest is not taken to be there. */
const cutLine = (r: { cutAt?: number }, what: 'file' | 'page'): string => (!r.cutAt ? '' : `${what === 'file' ? t('fileCut', { count: r.cutAt }) : t('pageCut', { count: r.cutAt })} `)

/** The work of bringing in a web page: a copy of the page as it reads now, kept as a source and prepared from its text. */
export async function openPageWork(p: ImportPorts, address: string, step: (text: string, stage?: number) => void): Promise<void> {
  const r = await p.service.importPage(address)
  if (!r.ok) throw new Error(r.reason)
  step('', 1)
  await p.refreshList()
  await p.select(r.id)
  p.setNotice(`${t('copyOfPage')} ${cutLine(r, 'page')}${await p.prepareFromText(r.id, step, 2)}`)
}
