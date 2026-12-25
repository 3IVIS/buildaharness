import type { Account, Folder, Message, Thread } from './model'
import {
  EmailProviderError, type ChangeSet, type DraftInput, type EmailProvider, type Page, type PageOptions, type SearchQuery,
} from './provider'

/**
 * What a signed-in account may change on the server (plans/aielia_email_sign_in_routes_plan.html, "Decisions of 2026-11-24").
 * Reading is always allowed. Moving (and the small changes that go with it: labels, stars, read marks, drafts) is allowed by default.
 * Sending and permanent deletion are each their own switch and are OFF unless the owner turns them on for that account.
 */
export interface AccountPermissions {
  /** Move, label, star, mark read, create a draft. Default true. */
  move: boolean
  /** Send a draft. Default false. */
  send: boolean
  /** Permanently remove mail (a delete of a message already in Trash). Moving to Trash is a move. Default false. */
  delete: boolean
}

export const DEFAULT_PERMISSIONS: AccountPermissions = { move: true, send: false, delete: false }

export function normalisePermissions(p?: Partial<AccountPermissions>): AccountPermissions {
  return { move: p?.move ?? DEFAULT_PERMISSIONS.move, send: p?.send ?? DEFAULT_PERMISSIONS.send, delete: p?.delete ?? DEFAULT_PERMISSIONS.delete }
}

const SWITCH_LABEL: Record<keyof AccountPermissions, string> = { move: 'Move mail', send: 'Send mail', delete: 'Delete mail for good' }

const refuse = (what: string, switchName: keyof AccountPermissions): never => {
  throw new EmailProviderError('not_permitted', `${what} is switched off for this account (turn on "${SWITCH_LABEL[switchName]}" in Email settings). Nothing was sent to the mail server.`)
}

/**
 * Wraps any provider so a switched-off action is refused BEFORE the call reaches the inner provider (and so before any network request).
 * The permissions are read on every call, so turning a switch on or off takes effect at once, without signing in again.
 * `delete` is the inner provider's "move to trash, or remove for good when already in trash": with the delete switch off, a message that is
 * not yet in Trash is still moved there through `move`, and a message already in Trash is left alone.
 */
export class GuardedProvider implements EmailProvider {
  readonly locateMoved?: EmailProvider['locateMoved']

  constructor(private readonly inner: EmailProvider, private readonly permissions: () => AccountPermissions) {
    if (inner.locateMoved) this.locateMoved = inner.locateMoved.bind(inner)
  }

  get account(): Account { return this.inner.account }

  listFolders(): Promise<Folder[]> { return this.inner.listFolders() }
  listMessages(folderId: string, opts?: PageOptions): Promise<Page<Message>> { return this.inner.listMessages(folderId, opts) }
  listThreads(folderId: string, opts?: PageOptions): Promise<Page<Thread>> { return this.inner.listThreads(folderId, opts) }
  getMessage(messageId: string): Promise<Message> { return this.inner.getMessage(messageId) }
  getThread(threadId: string): Promise<{ thread: Thread; messages: Message[] }> { return this.inner.getThread(threadId) }
  search(query: SearchQuery, opts?: PageOptions): Promise<Page<Message>> { return this.inner.search(query, opts) }
  listChanges(syncToken?: string): Promise<ChangeSet> { return this.inner.listChanges(syncToken) }

  async move(messageIds: string[], folderId: string): Promise<void> {
    if (!this.permissions().move) refuse('Moving mail', 'move')
    return this.inner.move(messageIds, folderId)
  }
  async label(messageIds: string[], folderId: string, add: boolean): Promise<void> {
    if (!this.permissions().move) refuse('Changing labels', 'move')
    return this.inner.label(messageIds, folderId, add)
  }
  async flag(messageIds: string[], starred: boolean): Promise<void> {
    if (!this.permissions().move) refuse('Starring mail', 'move')
    return this.inner.flag(messageIds, starred)
  }
  async markRead(messageIds: string[], read: boolean): Promise<void> {
    if (!this.permissions().move) refuse('Marking mail read', 'move')
    return this.inner.markRead(messageIds, read)
  }
  async createDraft(draft: DraftInput): Promise<Message> {
    if (!this.permissions().move) refuse('Saving a draft', 'move')
    return this.inner.createDraft(draft)
  }
  async send(draftId: string): Promise<Message> {
    if (!this.permissions().send) refuse('Sending mail', 'send')
    return this.inner.send(draftId)
  }
  async delete(messageIds: string[]): Promise<void> {
    const perms = this.permissions()
    if (perms.delete) return this.inner.delete(messageIds)
    // Delete switch off: a message that is not in Trash yet is MOVED there (a move, allowed when the move switch is on); one already in Trash is
    // left alone and the call is refused, because removing it would be permanent.
    if (!perms.move) refuse('Deleting mail', 'delete')
    const trash = (await this.inner.listFolders()).find((f) => f.kind === 'trash')
    if (!trash) refuse('Deleting mail (this account has no Trash folder to move it to)', 'delete')
    const msgs = await Promise.all(messageIds.map((id) => this.inner.getMessage(id)))
    if (msgs.some((m) => m.folderIds.includes(trash!.id))) refuse('Removing mail from Trash for good', 'delete')
    return this.inner.move(messageIds, trash!.id)
  }
}
