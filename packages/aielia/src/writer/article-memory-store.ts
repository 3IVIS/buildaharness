import { createMemoryAdapterTextStore, type MemoryAdapter } from '@buildaharness/runtime'
import { loadArticleFolder, serializeArticle, type ArticleBundle, type ArticleFolder } from './article-folder.js'
import type { ArticleStore } from './article-service.js'
import type { ArticleRef } from './writer-chat-state.js'

/**
 * An ArticleStore on any MemoryAdapter (IndexedDB in the browser, files on the desktop, in-memory in tests): the shared text store with this app's
 * keys (`writer:index`, `writer:article:<id>`, `writer:setting:<key>`). Each article is saved as its portable folder map, so what is stored is
 * exactly what an export holds and a damaged record is refused with a reason instead of being half-loaded.
 */
export function createMemoryAdapterArticleStore(memory: MemoryAdapter): ArticleStore {
  return createMemoryAdapterTextStore<ArticleBundle, ArticleRef, ArticleFolder>({
    memory,
    namespace: 'writer',
    recordWord: 'article',
    serialize: serializeArticle,
    read: loadArticleFolder,
    refOf: (id, bundle) => ({ id, title: bundle.meta.title, name: bundle.meta.name }),
    validRef: (r): r is ArticleRef => !!r && typeof r === 'object' && typeof (r as ArticleRef).id === 'string' && typeof (r as ArticleRef).title === 'string',
    unreadable: (id, reason) => `Article ${id} could not be read: ${reason}`,
  })
}
