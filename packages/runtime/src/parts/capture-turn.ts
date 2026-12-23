/**
 * Part: one turn of chat-held state, generic over the app's state, change and article types. What the person's message adds (comments, decisions,
 * corrections) is read by the app's own step and stored per article, not per session; a message that cannot be placed on an article is held
 * until the person says which one; and the block added to the system prompt (the record, the article text, the ideas, the style, the sources
 * and what is still open) is assembled in a fixed order. A failure of any kind gives the not-captured note, so an assistant cannot claim
 * something was saved that was not. The host supplies a port for storage and for the article list; the words are the app's.
 */
import { bulletLines, clipWithNote, contextBlock, type TurnContextRequest, type TurnContextSource } from './turn-context'
import { wrapUntrusted } from './untrusted'

export interface CapturePort<S, O, A extends { id: string; title: string }> {
  articles(): Promise<A[]> | A[]
  /** True when the article's text is shown to the model as outside content. Absent or false: as it is on the page. */
  wrapArticleText?(): Promise<boolean>
  load(): Promise<S>
  /** `base` is the state as `load` returned it: given, only what changed since is written, so changes made in between are kept. */
  save(state: S, base?: S): Promise<void>
  getActive(): Promise<string | undefined>
  setActive(articleId: string | undefined): Promise<void>
  getPending(): Promise<O[] | undefined>
  setPending(ops: O[] | undefined): Promise<void>
  articleText?(articleId: string): Promise<string | undefined>
  /** False when capture is turned off: the message is not read, but what is already recorded is still shown. */
  captureEnabled?(): Promise<boolean>
  ideasText?(articleId: string): Promise<string[]>
  styleText?(articleId: string): Promise<string>
  openItemsText?(articleId: string): Promise<string>
  sourcesText?(articleId: string): Promise<string>
}

export type CaptureStatus = 'captured' | 'needs_article' | 'not_captured'

/** What the app's own reading of a message gives back. */
export interface CaptureOutcome<S, O> {
  status: CaptureStatus
  state: S
  articleId?: string
  applied: string[]
  pendingOps?: O[]
}

export interface CaptureSteps<S, O, A> {
  /** Reads the message for what it adds (one model call). Its failure is a `not_captured` outcome. */
  capture(message: string, state: S, articles: A[]): Promise<CaptureOutcome<S, O>>
  /** Applies held changes to the article the person now names. */
  applyHeld(state: S, articleId: string, ops: readonly O[], now: string): S
  /** The record block for the system prompt. */
  renderRecord(state: S, articleId: string | undefined, articles: readonly A[]): string
}

export interface CaptureWords {
  needsArticle: string
  notCaptured: string
  maxArticleChars: number
  clipNote: string
  articleNote: (title: string) => string
  ideasNote: string
  styleNote: string
  sourcesNote: string
  openNote: string
  nothingOpen: string
}

export interface CapturedMessage<S, A> {
  state: S
  active: string | undefined
  articles: A[]
  /** Text for the answering model when capture could not finish ('' when it did). */
  note: string
  status: CaptureStatus | 'off'
}

/** Reads the message and stores what it adds. Shared by the full turn and by `recordMessage`. Throws only on a failure of the port itself. */
export async function captureAndStore<S, O, A extends { id: string; title: string }>(
  input: { message: string; port: CapturePort<S, O, A>; now?: string },
  steps: CaptureSteps<S, O, A>,
  words: Pick<CaptureWords, 'needsArticle' | 'notCaptured'>,
): Promise<CapturedMessage<S, A>> {
  const { port } = input
  const articles = await port.articles()
  const loaded: S = await port.load()
  let state: S = loaded
  let active = await port.getActive()
  const pending = await port.getPending()

  const capturing = port.captureEnabled ? await port.captureEnabled() : true
  const result: CaptureOutcome<S, O> = capturing ? await steps.capture(input.message, state, articles) : { status: 'captured', state, applied: [], articleId: undefined }
  let note = ''
  if (result.status === 'not_captured') {
    note = words.notCaptured
  } else if (result.status === 'needs_article') {
    await port.setPending([...(pending ?? []), ...(result.pendingOps ?? [])])
    note = words.needsArticle
  } else {
    state = result.state
    if (result.articleId) active = result.articleId
    // The person answered "which article" earlier: the held items now go to the article this message names.
    if (pending && pending.length > 0 && result.articleId) {
      state = steps.applyHeld(state, result.articleId, pending, input.now ?? new Date().toISOString())
      await port.setPending(undefined)
    }
    if (result.applied.length > 0 || state !== result.state || (pending && pending.length > 0 && result.articleId)) await port.save(state, loaded)
    await port.setActive(active)
  }
  return { state, active, articles, note, status: capturing ? result.status : 'off' }
}

/** Only the recording half of a turn: the message is read and kept exactly as in a full turn, but no reply is written. Never throws: a failure is `not_captured`. */
export async function recordMessage<S, O, A extends { id: string; title: string }>(
  input: { message: string; port: CapturePort<S, O, A>; now?: string },
  steps: CaptureSteps<S, O, A>,
  words: Pick<CaptureWords, 'needsArticle' | 'notCaptured'>,
): Promise<{ status: CaptureStatus | 'off' }> {
  try {
    return { status: (await captureAndStore(input, steps, words)).status }
  } catch {
    return { status: 'not_captured' }
  }
}

/** The text to append to the system prompt for this turn (empty when there is nothing to say). Never throws: a failure returns the not-captured note. */
export async function buildCaptureContext<S, O, A extends { id: string; title: string }>(
  input: { message: string; port: CapturePort<S, O, A>; now?: string },
  steps: CaptureSteps<S, O, A>,
  words: CaptureWords,
): Promise<string> {
  try {
    const { port } = input
    const { state, active, articles, note } = await captureAndStore(input, steps, words)
    let articleBlock = ''
    if (active && port.articleText) {
      const text = await port.articleText(active)
      if (text !== undefined) {
        const title = articles.find((a) => a.id === active)?.title ?? active
        const clipped = clipWithNote(text, words.maxArticleChars, words.clipNote)
        const shown = (await port.wrapArticleText?.()) === true ? wrapUntrusted(clipped) : clipped
        articleBlock = contextBlock(words.articleNote(title), shown)
      }
    }
    const ideasBlock = active && port.ideasText ? contextBlock(words.ideasNote, bulletLines(await port.ideasText(active))) : ''
    const styleBlock = active && port.styleText ? contextBlock(words.styleNote, await port.styleText(active)) : ''
    const sourcesBlock = active && port.sourcesText ? contextBlock(words.sourcesNote, await port.sourcesText(active)) : ''
    let openBlock = ''
    if (active && port.openItemsText) {
      const open = await port.openItemsText(active)
      openBlock = open ? contextBlock(words.openNote, open) : words.nothingOpen
    }
    return steps.renderRecord(state, active, articles) + articleBlock + styleBlock + sourcesBlock + openBlock + ideasBlock + note
  } catch {
    return words.notCaptured
  }
}

/** `buildCaptureContext` as a turn's context source: the app gives its port, its words and its steps for the turn's model. */
export function captureContextSource<S, O, A extends { id: string; title: string }>(rule: {
  port: CapturePort<S, O, A>
  words: CaptureWords
  steps: (turn: TurnContextRequest) => CaptureSteps<S, O, A>
}): TurnContextSource {
  return (turn) => buildCaptureContext({ message: turn.message, port: rule.port }, rule.steps(turn), rule.words)
}

/** The minimal storage the memory-backed port needs. */
export interface KeyValueMemory {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<void>
}

/** A port backed by a key-value memory: the state under one key (read through `parse`, an unreadable one is `empty`), the active article and the held changes under their own. */
export function createMemoryCapturePort<S, O, A extends { id: string; title: string }>(
  memory: KeyValueMemory,
  articles: () => Promise<A[]> | A[],
  rule: { keys: { state: string; active: string; pending: string }; parse: (raw: unknown) => S | undefined; empty: () => S },
): CapturePort<S, O, A> {
  return {
    articles,
    async load() {
      return rule.parse(await memory.get(rule.keys.state)) ?? rule.empty()
    },
    async save(state) {
      await memory.set(rule.keys.state, state)
    },
    async getActive() {
      const v = await memory.get(rule.keys.active)
      return typeof v === 'string' ? v : undefined
    },
    async setActive(articleId) {
      if (articleId === undefined) await memory.delete(rule.keys.active)
      else await memory.set(rule.keys.active, articleId)
    },
    async getPending() {
      const v = await memory.get(rule.keys.pending)
      return Array.isArray(v) ? (v as O[]) : undefined
    },
    async setPending(ops) {
      if (!ops || ops.length === 0) await memory.delete(rule.keys.pending)
      else await memory.set(rule.keys.pending, ops)
    },
  }
}
