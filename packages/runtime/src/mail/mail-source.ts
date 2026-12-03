// The mail contract a design's `mailbox` port names. The provider interface (`EmailProvider`) is the one every backend
// implements; it is split here into the side that reads and the side that changes things, so a part that only reads can be given
// only the read side. Browser-safe, no node:* imports.
import type { Account, Folder, Message, Thread } from './model'
import type { ChangeSet, DraftInput, EmailProvider, Page, PageOptions, SearchQuery } from './provider'
import { GuardedProvider, type AccountPermissions } from './guarded-provider'
import { mayReadMessage, type FolderRef } from './privacy'
import type { ItemSource } from './item-source'

/** The read side of a mailbox. */
export interface MailSource {
  readonly account: Account
  listFolders(): Promise<Folder[]>
  listMessages(folderId: string, opts?: PageOptions): Promise<Page<Message>>
  listThreads(folderId: string, opts?: PageOptions): Promise<Page<Thread>>
  getMessage(messageId: string): Promise<Message>
  getThread(threadId: string): Promise<{ thread: Thread; messages: Message[] }>
  search(query: SearchQuery, opts?: PageOptions): Promise<Page<Message>>
  listChanges(syncToken?: string): Promise<ChangeSet>
}

/** The write side. Reached only through a guarded provider, so a switched-off action never leaves the app. */
export interface MailWriter {
  move(messageIds: string[], folderId: string): Promise<void>
  label(messageIds: string[], folderId: string, add: boolean): Promise<void>
  flag(messageIds: string[], starred: boolean): Promise<void>
  markRead(messageIds: string[], read: boolean): Promise<void>
  createDraft(draft: DraftInput): Promise<Message>
  send(draftId: string): Promise<Message>
  delete(messageIds: string[]): Promise<void>
  locateMoved?: EmailProvider['locateMoved']
}

/** A mailbox as both sides together: the same object every backend already is. */
export type Mailbox = MailSource & MailWriter

/** The read side of a provider, with nothing that changes mail reachable from it. */
export function mailSourceOf(provider: EmailProvider): MailSource {
  return {
    get account() { return provider.account },
    listFolders: () => provider.listFolders(),
    listMessages: (f, o) => provider.listMessages(f, o),
    listThreads: (f, o) => provider.listThreads(f, o),
    getMessage: (id) => provider.getMessage(id),
    getThread: (id) => provider.getThread(id),
    search: (q, o) => provider.search(q, o),
    listChanges: (t) => provider.listChanges(t),
  }
}

/** The write side of a provider, behind the account's switches (read on every call). */
export function mailWriterOf(provider: EmailProvider, permissions: () => AccountPermissions): MailWriter {
  const g = new GuardedProvider(provider, permissions)
  return {
    move: (ids, f) => g.move(ids, f),
    label: (ids, f, add) => g.label(ids, f, add),
    flag: (ids, s) => g.flag(ids, s),
    markRead: (ids, r) => g.markRead(ids, r),
    createDraft: (d) => g.createDraft(d),
    send: (id) => g.send(id),
    delete: (ids) => g.delete(ids),
    ...(g.locateMoved ? { locateMoved: g.locateMoved } : {}),
  }
}

export interface MailThreadSourceOptions {
  /** The folder whose threads are listed. Default: the inbox. */
  folderId?: string
  /**
   * List the threads the privacy gate would refuse too (default false). They still reach no model: `mailJudgeParts.render` checks the gate for
   * every message again and skips them. This is for a judgement that cuts the listing into chunks BEFORE the withheld are dropped
   * (`chunkBeforeRender`), as Aielia's catch-up does. `get` is unchanged.
   */
  listWithheld?: boolean
}

/**
 * The threads of one folder as an `ItemSource`, so a judgement can run over a mailbox as over a folder of documents. Threads whose
 * mail the privacy gate refuses (account switched off, folder or sender excluded: any message of the thread) are not listed and are
 * not returned by `get`: they never reach a model. The listing is a hint of what exists; the gate is applied here, not by the caller.
 */
export function mailThreadSource(source: MailSource, options: MailThreadSourceOptions = {}): ItemSource<Thread> {
  const folderOf = async (): Promise<string | undefined> => options.folderId ?? (await source.listFolders()).find((f) => f.kind === 'inbox')?.id
  const mayRead = async (thread: Thread): Promise<boolean> => {
    if (!source.account.aieliaMayRead) return false
    const folders: FolderRef[] = await source.listFolders()
    const { messages } = await source.getThread(thread.id)
    return messages.every((m) => mayReadMessage(source.account, m, folders))
  }
  return {
    id: (t) => t.id,
    async list(opts = {}) {
      const folderId = await folderOf()
      if (!folderId || !source.account.aieliaMayRead) return { items: [] }
      const page = await source.listThreads(folderId, opts)
      const items: Thread[] = []
      for (const t of page.items) if (options.listWithheld || (await mayRead(t))) items.push(t)
      return { items, ...(page.nextPageToken ? { nextPageToken: page.nextPageToken } : {}) }
    },
    async get(id) {
      try {
        const { thread } = await source.getThread(id)
        return (await mayRead(thread)) ? thread : undefined
      } catch (e) {
        if ((e as { code?: string }).code === 'not_found') return undefined
        throw e
      }
    },
    async changes(token) {
      const set = await source.listChanges(token)
      return {
        changed: set.changes.filter((c) => c.type === 'upsert').map((c) => c.messageId),
        removed: set.changes.filter((c) => c.type === 'delete').map((c) => c.messageId),
        token: set.syncToken,
        fullResyncNeeded: set.fullResyncNeeded,
      }
    },
  }
}
