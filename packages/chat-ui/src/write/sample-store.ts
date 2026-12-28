import type { ArticleStore } from '@buildaharness/aielia'
import { SAMPLE_ARTICLE_ID } from './sample-article'

/** Which article was open: the one thing about their own work that the sample's page has to remember besides the articles. */
const ACTIVE_KEY = 'writer:active-article'

/**
 * The keyless page's store. The sample article and everything set while looking at it (chat, models, permissions) stay in `memory`; an article
 * the visitor makes or brings goes to `own`, the workspace a key opens, so it survives key setup, a saved key and a reload. Nothing of the
 * sample is ever written to `own`. `own` is absent where the browser keeps nothing: then everything is in memory.
 */
export function sampleStore(memory: ArticleStore, own: ArticleStore | undefined): ArticleStore {
  if (!own) return memory
  const at = (id: string): ArticleStore => (id === SAMPLE_ARTICLE_ID ? memory : own)
  return {
    // Theirs first, so that a fresh visit opens their work rather than the sample.
    list: async () => [...(await own.list()).filter((a) => a.id !== SAMPLE_ARTICLE_ID), ...(await memory.list())],
    load: (id) => at(id).load(id),
    save: (id, bundle) => at(id).save(id, bundle),
    remove: (id) => at(id).remove(id),
    async getSetting(key) {
      const here = await memory.getSetting(key)
      return here === undefined && key === ACTIVE_KEY ? own.getSetting(key) : here
    },
    async setSetting(key, value) {
      await memory.setSetting(key, value)
      if (key === ACTIVE_KEY && value !== SAMPLE_ARTICLE_ID) await own.setSetting(key, value)
    },
    // "Delete all my data" means theirs as well.
    async clearAll() {
      for (const a of await memory.list()) await memory.remove(a.id)
      if (own.clearAll) await own.clearAll()
      else for (const a of await own.list()) await own.remove(a.id)
    },
  }
}
