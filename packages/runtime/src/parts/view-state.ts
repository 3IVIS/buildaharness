// View state: pure pieces of the state a screen subscribes to. A store with subscribe/getSnapshot (the shape React's
// useSyncExternalStore and Ink take), and how a block of captured output is told apart for styling.

/** A store a screen subscribes to: `subscribe` returns the unsubscribe, `getSnapshot` the current value. */
export interface ViewStore<T> {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => T
}

/** A store you also set; every listener is told on each `set`. */
export class SettableViewStore<T> implements ViewStore<T> {
  private listeners = new Set<() => void>()
  constructor(private value: T) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = (): T => this.value

  set(value: T): void {
    this.value = value
    this.notify()
  }

  protected notify(): void {
    for (const listener of this.listeners) listener()
  }
}

/** A settable store holding `initial`. */
export const createViewStore = <T>(initial: T): SettableViewStore<T> => new SettableViewStore(initial)

/** Which style a committed output line gets. `margin` is a blank spacer between turns. */
export type LineKind = 'user' | 'assistant' | 'tool' | 'error' | 'system' | 'margin' | 'plan' | 'approval'

export interface LineClassRules {
  /** Marker a plan line starts with. */
  planPrefix: string
  /** Label an assistant reply starts with. */
  assistantPrefix: string
  /** Prefixes a tool-step line starts with. */
  toolPrefixes: readonly string[]
}

/**
 * Classifies one already-merged committed block: standard error is `error`; a plan marker `plan`; an open stream or the
 * assistant label `assistant`; a tool-step prefix `tool`; anything else `system`. All lines of a block share its kind.
 */
export function classifyLogBlock(mergedText: string, streamedReplyWasOpen: boolean, stream: 'stdout' | 'stderr', rules: LineClassRules): LineKind {
  if (stream === 'stderr') return 'error'
  const head = mergedText.trimStart()
  if (head.startsWith(rules.planPrefix)) return 'plan'
  if (streamedReplyWasOpen || head.startsWith(rules.assistantPrefix)) return 'assistant'
  if (rules.toolPrefixes.some((prefix) => head.startsWith(prefix))) return 'tool'
  return 'system'
}

/** Removes a leading label (and the blank line before it, and one space after it, or all white space after it) so a reply shows as its own text. Text that does not start with the label is returned as it is. */
export function stripLeadingLabel(text: string, label: string, spaceAfter: 'one' | 'all' = 'all'): string {
  const head = text.trimStart()
  if (!head.startsWith(label)) return text
  const rest = head.slice(label.length)
  return spaceAfter === 'one' ? (/^\s/.test(rest) ? rest.slice(1) : rest) : rest.trimStart()
}

/**
 * Takes what arrives faster than a screen should redraw (the words of a streaming answer, the text of a draft as it grows) and shows the newest
 * value at most once per interval: the first value starts a timer, later ones only replace (or, with `merge`, add to) the value, and when the timer
 * fires `show` gets the value as it is then. `end` drops a pending show (the finished value is shown by the caller).
 */
export function createThrottledSink<T>(show: (value: T) => void, options: { intervalMs?: number; start?: T; merge?: (current: T, pushed: T) => T } = {}): { push: (value: T) => void; end: () => void } {
  let value = options.start as T
  let timer: ReturnType<typeof setTimeout> | undefined
  const fire = (): void => {
    timer = undefined
    show(value)
  }
  return {
    push: (pushed) => {
      value = options.merge ? options.merge(value, pushed) : pushed
      if (!timer) timer = setTimeout(fire, options.intervalMs ?? 80)
    },
    end: () => {
      if (timer) clearTimeout(timer)
      timer = undefined
    },
  }
}
