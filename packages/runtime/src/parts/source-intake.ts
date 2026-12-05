import { acceptNewPassage, recheckPassage, type PassageSource } from './source-passages'

/**
 * Part: bringing a source's text in. Two steps, each with the app's own pieces as ports.
 *  - `fetchSourceText` decides whether a source can be read at all, reads its address, makes the text readable and cuts it; it says
 *    why when it cannot, and whether the source is to be marked unreachable.
 *  - `receiveSourceText` applies a new text to a source: the first text becomes the passage; the same text keeps it current; a
 *    different text is held aside (the stored passage and every check stay as they were) and the caller's `assess` judges what it touches.
 * Generic over the app's source type (it needs only `PassageSource` and a `fetchedPassage` field) and over what `assess` returns.
 */

export interface HeldSource extends PassageSource {
  id: string
  fetchedPassage?: string
}

export interface FetchSourceOptions<S> {
  /** Reads a page's text; absent where pages cannot be read. */
  fetchWeb?: (url: string) => Promise<string>
  /** Whether the source has a readable address (the app's rule: its kinds and an http address). */
  isReadable: (source: S) => boolean
  /** The address actually fetched (e.g. the raw URL of a repository file); defaults to the source's address. */
  fetchAddress?: (address: string) => string
  /** Makes the fetched text readable (e.g. markup to text), by the source's kind. */
  toReadable?: (raw: string, source: S) => string
  maxChars: number
  /** The app's wording, in the app's own words. */
  messages: { notReadable: string; unavailable: string; noText: string }
}

export type FetchedSource =
  | { status: 'text'; text: string }
  | { status: 'not_a_link' | 'unavailable'; reason: string }
  | { status: 'unreachable'; reason: string }

export async function fetchSourceText<S extends { address?: string }>(source: S, options: FetchSourceOptions<S>): Promise<FetchedSource> {
  if (!options.isReadable(source)) return { status: 'not_a_link', reason: options.messages.notReadable }
  if (!options.fetchWeb) return { status: 'unavailable', reason: options.messages.unavailable }
  const address = source.address as string
  let text: string
  try {
    const raw = await options.fetchWeb(options.fetchAddress?.(address) ?? address)
    const readable = options.toReadable ? options.toReadable(raw, source) : raw
    text = readable.slice(0, options.maxChars).trim()
  } catch (e) {
    return { status: 'unreachable', reason: e instanceof Error ? e.message : String(e) }
  }
  if (!text) return { status: 'unreachable', reason: options.messages.noText }
  return { status: 'text', text }
}

export interface ReceiveSourcePorts<S, A, I> {
  now: () => string
  /** Stores the source (and, when a judgement was made, the record it changed). */
  save: (source: S, assessed?: A) => Promise<void>
  /** Judges which records the changed text touches. Called only when the text differs from the stored passage. */
  assess: (source: S, before: string, after: string) => Promise<{ assessed: A; impacts: I[] }>
}

export async function receiveSourceText<S extends HeldSource, A, I>(source: S, text: string, ports: ReceiveSourcePorts<S, A, I>): Promise<{ status: 'read' | 'unchanged' | 'changed'; impacts: I[] }> {
  if (source.passage === undefined) {
    await ports.save(acceptNewPassage(source, text, ports.now()))
    return { status: 'read', impacts: [] }
  }
  const rechecked = recheckPassage(source, { passage: text }, ports.now())
  if (rechecked.freshness !== 'changed') {
    await ports.save({ ...rechecked, fetchedPassage: undefined })
    return { status: 'unchanged', impacts: [] }
  }
  const { assessed, impacts } = await ports.assess(source, source.passage, text)
  await ports.save({ ...rechecked, fetchedPassage: text }, assessed)
  return { status: 'changed', impacts }
}

/** The writer takes the new text a re-read found: it becomes the stored passage. Nothing waiting is a refusal. */
export function acceptHeldText<S extends HeldSource>(source: S | undefined, now: string): { ok: true; source: S } | { ok: false } {
  if (!source?.fetchedPassage) return { ok: false }
  return { ok: true, source: { ...acceptNewPassage(source, source.fetchedPassage, now), fetchedPassage: undefined } }
}
