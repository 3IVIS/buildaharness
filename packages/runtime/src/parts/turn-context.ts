// Blocks of context added to the system prompt of one turn: each is a note that says what the text is and how to treat it, then the text.
// Pure: what to say and which text is the app's; the shape and the clipping are here.
import type { ILLMClient, TokenUsage } from '../llm-client'
import { wrapUntrusted } from './untrusted-wrap'

/** What a context source gets for one turn: the person's message and the turn's model, for a source that reads the message. */
export interface TurnContextRequest {
  message: string
  llmClient: ILLMClient
  model?: string
  onUsage?: (usage: TokenUsage) => void
}

/** An app's own context for a turn: the text to append to the system prompt ('' when there is nothing to say). */
export type TurnContextSource = (turn: TurnContextRequest) => Promise<string>

/** The sources as one, run in order, their texts joined. A source that fails adds nothing; one that must say it failed returns that text itself. */
export function joinContextSources(sources: readonly (TurnContextSource | undefined)[]): TurnContextSource {
  return async (turn) => {
    let out = ''
    for (const source of sources) {
      if (!source) continue
      try {
        out += await source(turn)
      } catch {
        // Context is an addition to the prompt: the turn goes on without it.
      }
    }
    return out
  }
}

/** One block: a blank line, the note in square brackets, then the body. Empty when there is no body. */
export function contextBlock(note: string, body: string | undefined | null): string {
  return body ? `\n\n[${note}]\n${body}` : ''
}

/** A text cut to `max` characters with a line saying the rest is not shown; unchanged when it fits. */
export function clipWithNote(text: string, max: number, note = '[... the rest is not shown]'): string {
  return text.length > max ? `${text.slice(0, max)}\n${note}` : text
}

/** A list as bullet lines, or undefined when it is empty. */
export function bulletLines(items: readonly string[]): string | undefined {
  return items.length > 0 ? items.map((t) => `- ${t}`).join('\n') : undefined
}

/** Typed text as one line of at most `max` characters, so it cannot pass for another line or a heading of what a model reads. */
export function clipLine(text: string, max: number): string {
  const flat = text.split(/\s+/).filter(Boolean).join(' ')
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

export interface TextBudget {
  /** Keeps room for text that must still get in, for example the ids of items that may never be left out. */
  hold(chars: number): void
  /** Counts text that is shown whatever the budget says. */
  spend(chars: number): void
  /**
   * Takes a line when it fits beside what is held, and says whether it did. `release` is what was held for this very item and is
   * given back when it gets in. `heading` must fit with it but is not counted here: `spend` it once for the section.
   */
  take(text: string, options?: { release?: number; heading?: string }): boolean
}

/** A character budget for text built in order of importance; every text costs its length and one line break. */
export function createTextBudget(budgetChars: number): TextBudget {
  let used = 0
  let held = 0
  return {
    hold: (chars) => void (held += chars),
    spend: (chars) => void (used += chars),
    take(text, { release = 0, heading } = {}) {
      const probe = heading === undefined ? text : `${heading}\n${text}`
      if (used + probe.length + 1 + held - release > budgetChars) return false
      used += text.length + 1
      held -= release
      return true
    },
  }
}

export interface OutlineRules<T> {
  /** One line for an item. Line breaks in it are removed. */
  label(item: T): string
  children?(item: T): readonly T[] | undefined
  /** The largest number of characters of the outline, before the outside-content tags. */
  budgetChars: number
  /** The line that says how many items did not fit. */
  moreNote?: (count: number) => string
}

/**
 * Records as an indented outline for a model, within a budget, marked as outside content. Levels are filled top down, so the shape of the whole
 * survives a small budget: every item of one level is taken before any of the next, and a shown item's parent is always shown. Empty without items.
 */
export function renderOutline<T>(items: readonly T[], rules: OutlineRules<T>): string {
  const moreNote = rules.moreNote ?? ((n: number) => `[${n} more not shown]`)
  interface Node { line: string; kids: Node[]; shown: boolean }
  const roots: Node[] = []
  const queue: { item: T; depth: number; into: Node[] }[] = items.map((item) => ({ item, depth: 0, into: roots }))
  const all: Node[] = []
  const seen = new Set<T>()
  for (let i = 0; i < queue.length; i++) {
    const { item, depth, into } = queue[i]
    if (seen.has(item)) continue
    seen.add(item)
    const node: Node = { line: `${'  '.repeat(depth)}- ${rules.label(item).split(/[\r\n\u2028\u2029]+/).join(' ')}`, kids: [], shown: false }
    into.push(node)
    all.push(node)
    for (const child of rules.children?.(item) ?? []) queue.push({ item: child, depth: depth + 1, into: node.kids })
  }
  if (all.length === 0) return ''
  const full = all.reduce((sum, n) => sum + n.line.length + 1, -1)
  // Only a cut outline needs room for the note.
  const room = full <= rules.budgetChars ? rules.budgetChars : rules.budgetChars - moreNote(all.length).length - 1
  let used = -1
  let count = 0
  for (const node of all) {
    if (used + node.line.length + 1 > room) break
    used += node.line.length + 1
    node.shown = true
    count++
  }
  const lines: string[] = []
  const write = (nodes: Node[]): void => {
    for (const node of nodes) {
      if (!node.shown) continue
      lines.push(node.line)
      write(node.kids)
    }
  }
  write(roots)
  if (count < all.length) lines.push(moreNote(all.length - count))
  return wrapUntrusted(lines.join('\n'))
}
