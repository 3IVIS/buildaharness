/**
 * Part: the chat-held state port backed by a record store. Each text's comments and corrections live in the text's own record (so they travel
 * with an export), the active text and any held changes in the store's settings. Loading gathers the records of every text into one state;
 * saving writes back, text by text, only the ones the message touched (so a long step on another text does not hold up the chat), each in that
 * text's own turn. The texts the answering model is shown (open items, sources, style, ideas, the text itself) are read from the record.
 * Generic over the app's record, state and records types. Browser-safe.
 */
import type { CapturePort } from './capture-turn'
import type { TextStore } from './text-store'

export interface StoreCaptureRule<B, S, R> {
  keys: { active: string; pending: string }
  empty(): S
  /** Adds one record's chat state to the gathered state. */
  absorb(state: S, bundle: B): void
  /** The chat state of one text, out of the gathered state. */
  recordsOf(state: S, id: string): R
  /** Writes one text's chat state; `base` is what was read before the change (only the difference is then applied). */
  write(id: string, next: R, base: R | undefined): Promise<void>
  /** What the answering model is shown, read from a text's record. */
  texts: {
    text(bundle: B): string
    openItems(bundle: B): string
    sources(bundle: B): string
    style(bundle: B): string
    ideas(bundle: B): string[]
  }
  wrapArticleText?: () => Promise<boolean>
  captureEnabled?: () => Promise<boolean>
}

export function createStoreCapturePort<B, Ref extends { id: string; title: string }, S, O, R>(store: TextStore<B, Ref>, rule: StoreCaptureRule<B, S, R>): CapturePort<S, O, Ref> {
  const read = async <T>(id: string, pick: (b: B) => T, none: T): Promise<T> => {
    const b = await store.load(id)
    return b ? pick(b) : none
  }
  return {
    articles: () => store.list(),
    openItemsText: (id) => read(id, rule.texts.openItems, ''),
    sourcesText: (id) => read(id, rule.texts.sources, ''),
    styleText: (id) => read(id, rule.texts.style, ''),
    ideasText: (id) => read(id, rule.texts.ideas, []),
    wrapArticleText: rule.wrapArticleText,
    captureEnabled: rule.captureEnabled,
    async articleText(id) {
      const b = await store.load(id)
      return b ? rule.texts.text(b) : undefined
    },
    async load() {
      const state = rule.empty()
      for (const ref of await store.list()) {
        const b = await store.load(ref.id)
        if (b) rule.absorb(state, b)
      }
      return state
    },
    async save(state, base) {
      for (const ref of await store.list()) {
        const next = rule.recordsOf(state, ref.id)
        const was = base && rule.recordsOf(base, ref.id)
        // A text the message did not touch is left alone.
        if (was && JSON.stringify(was) === JSON.stringify(next)) continue
        await rule.write(ref.id, next, was)
      }
    },
    async getActive() {
      const v = await store.getSetting(rule.keys.active)
      return typeof v === 'string' ? v : undefined
    },
    async setActive(articleId) {
      await store.setSetting(rule.keys.active, articleId)
    },
    async getPending() {
      const v = await store.getSetting(rule.keys.pending)
      return Array.isArray(v) ? (v as O[]) : undefined
    },
    async setPending(ops) {
      await store.setSetting(rule.keys.pending, ops && ops.length > 0 ? ops : undefined)
    },
  }
}
