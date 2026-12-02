// Where a judgement gets its items from. A folder of documents is one source, a mailbox another: `judgeBatch` needs only
// "list the items, get one by id", so the same batching, skipping and wrapping run over either. Browser-safe, no node:* imports.
import { listDocuments, readDocument, type DocumentFolder, type DocumentRead, type DocumentRef } from '../parts/documents'

export interface ItemListOptions {
  /** Opaque cursor from a previous page's `nextPageToken`. */
  pageToken?: string
  limit?: number
  /** ISO instant: only items from then on. A source may ignore it; the caller filters again. */
  since?: string
}

export interface ItemPage<I> {
  items: I[]
  /** Absent on the last page. */
  nextPageToken?: string
}

export interface ItemChanges {
  /** Items added or changed since the token. */
  changed: string[]
  /** Items that are gone. */
  removed: string[]
  /** Pass this to the next call. */
  token: string
  /** The source no longer knows the token: list everything again. */
  fullResyncNeeded: boolean
}

/** Items of one kind, listed and fetched by id. Every item an app lets a model read must have passed the app's read gate first; a source does not decide that. */
export interface ItemSource<I> {
  /** The stable id of an item. */
  id(item: I): string
  list(options?: ItemListOptions): Promise<ItemPage<I>>
  /** The item, or undefined when there is none with that id. */
  get(id: string): Promise<I | undefined>
  /** Changes since a token. Absent when the source cannot tell. */
  changes?(token?: string): Promise<ItemChanges>
}

/** A page of everything a source has, following the cursor (at most `maxPages`, default 100). */
export async function listAllItems<I>(source: ItemSource<I>, options: { since?: string; pageSize?: number; maxPages?: number } = {}): Promise<I[]> {
  const out: I[] = []
  let pageToken: string | undefined
  for (let i = 0; i < (options.maxPages ?? 100); i++) {
    const page = await source.list({ pageToken, limit: options.pageSize, since: options.since })
    out.push(...page.items)
    if (!page.nextPageToken) break
    pageToken = page.nextPageToken
  }
  return out
}

/** The documents of a folder as an `ItemSource` (the list is the folder's one listing, paged by position). */
export function documentItemSource(folder: DocumentFolder): ItemSource<DocumentRef> & { read(ref: DocumentRef): Promise<DocumentRead> } {
  return {
    id: (d) => d.id,
    async list(options = {}) {
      const all = (await listDocuments(folder)).documents
      const start = options.pageToken ? Number(options.pageToken) || 0 : 0
      const end = options.limit ? start + options.limit : all.length
      return { items: all.slice(start, end), ...(end < all.length ? { nextPageToken: String(end) } : {}) }
    },
    async get(id) {
      return (await listDocuments(folder)).documents.find((d) => d.id === id)
    },
    read: (ref) => readDocument(folder, ref),
  }
}
