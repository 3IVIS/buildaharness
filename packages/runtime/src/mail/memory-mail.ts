// A small in-memory mailbox for contract tests and examples: the records you give it, listed in date order, every change
// kept in a change log. It is a `EmailProvider`, so it also goes behind the guarded provider. Browser-safe.
import type { Account, Folder, Message, Thread } from './model'
import { EmailProviderError, type ChangeSet, type DraftInput, type EmailProvider, type MessageChange, type Page, type PageOptions, type SearchQuery } from './provider'

export interface MemoryMailboxData {
  account: Account
  folders: Folder[]
  messages: Message[]
}

const DEFAULT_LIMIT = 50
const page = <T>(all: T[], opts?: PageOptions): Page<T> => {
  const start = opts?.pageToken ? Number(opts.pageToken) || 0 : 0
  const end = start + (opts?.limit ?? DEFAULT_LIMIT)
  return { items: all.slice(start, end), ...(end < all.length ? { nextPageToken: String(end) } : {}) }
}

export function createMemoryMailbox(data: MemoryMailboxData): EmailProvider & { sent: Message[] } {
  const { account } = structuredClone({ account: data.account })
  const folders = structuredClone(data.folders)
  const messages = new Map(structuredClone(data.messages).map((m) => [m.id, m]))
  const log: MessageChange[] = []
  const sent: Message[] = []
  let seq = 0
  const need = (id: string): Message => {
    const m = messages.get(id)
    if (!m) throw new EmailProviderError('not_found', `No message ${id}`)
    return m
  }
  const touch = (ids: string[], f: (m: Message) => void): void => {
    for (const id of ids) { f(need(id)); log.push({ type: 'upsert', messageId: id }) }
  }
  const threadsOf = (folderId?: string): Thread[] => {
    const byThread = new Map<string, Message[]>()
    for (const m of messages.values()) byThread.set(m.threadId, [...(byThread.get(m.threadId) ?? []), m])
    const out: Thread[] = []
    for (const [id, ms] of byThread) {
      ms.sort((a, b) => a.date.localeCompare(b.date))
      const folderIds = [...new Set(ms.flatMap((m) => m.folderIds))]
      if (folderId && !folderIds.includes(folderId)) continue
      out.push({
        id, accountId: account.id, providerId: id, subject: ms[0]!.subject, messageIds: ms.map((m) => m.id), folderIds,
        participants: [...new Map(ms.flatMap((m) => [m.from, ...m.to]).map((a) => [a.address, a])).values()],
        lastMessageAt: ms[ms.length - 1]!.date, unread: ms.some((m) => !m.flags.read),
      })
    }
    return out.sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt) || (a.id < b.id ? -1 : 1))
  }
  const since = (opts?: PageOptions) => (t: Thread) => !opts?.since || t.lastMessageAt >= opts.since
  return {
    account,
    sent,
    async listFolders() { return structuredClone(folders) },
    async listMessages(folderId, opts) {
      const all = [...messages.values()].filter((m) => m.folderIds.includes(folderId) && (!opts?.since || m.date >= opts.since)).sort((a, b) => b.date.localeCompare(a.date))
      return page(structuredClone(all), opts)
    },
    async listThreads(folderId, opts) { return page(structuredClone(threadsOf(folderId).filter(since(opts))), opts) },
    async getMessage(id) { return structuredClone(need(id)) },
    async getThread(id) {
      const thread = threadsOf().find((t) => t.id === id)
      if (!thread) throw new EmailProviderError('not_found', `No thread ${id}`)
      return structuredClone({ thread, messages: thread.messageIds.map((m) => need(m)) })
    },
    async search(q: SearchQuery, opts) {
      const text = q.text?.toLowerCase()
      const all = [...messages.values()].filter((m) =>
        (!text || `${m.subject} ${m.from.address} ${m.textBody}`.toLowerCase().includes(text)) &&
        (!q.from || m.from.address.toLowerCase() === q.from.toLowerCase()) && (!q.folderId || m.folderIds.includes(q.folderId)) &&
        (!q.unreadOnly || !m.flags.read) && (!q.after || m.date >= q.after) && (!q.before || m.date <= q.before))
      return page(structuredClone(all.sort((a, b) => b.date.localeCompare(a.date))), opts)
    },
    async move(ids, folderId) { touch(ids, (m) => { m.folderIds = [folderId] }) },
    async label(ids, folderId, add) { touch(ids, (m) => { m.folderIds = add ? [...new Set([...m.folderIds, folderId])] : m.folderIds.filter((f) => f !== folderId) }) },
    async flag(ids, starred) { touch(ids, (m) => { m.flags = { ...m.flags, starred } }) },
    async markRead(ids, read) { touch(ids, (m) => { m.flags = { ...m.flags, read } }) },
    async createDraft(d: DraftInput) {
      const id = `draft-${++seq}`
      const drafts = folders.find((f) => f.kind === 'drafts')
      const m = {
        id, accountId: account.id, threadId: d.threadId ?? id, providerId: id, folderIds: drafts ? [drafts.id] : [],
        from: { address: account.address }, to: d.to, cc: d.cc ?? [], subject: d.subject, date: new Date(0).toISOString(), headers: {},
        textBody: d.textBody, attachments: [], flags: { read: true, starred: false, draft: true },
      } as unknown as Message
      messages.set(id, m)
      log.push({ type: 'upsert', messageId: id })
      return structuredClone(m)
    },
    async send(draftId) {
      const m = need(draftId)
      const out = folders.find((f) => f.kind === 'sent')
      m.folderIds = out ? [out.id] : []
      m.flags = { ...m.flags, draft: false }
      sent.push(structuredClone(m))
      log.push({ type: 'upsert', messageId: draftId })
      return structuredClone(m)
    },
    async delete(ids) {
      for (const id of ids) { need(id); messages.delete(id); log.push({ type: 'delete', messageId: id }) }
    },
    async listChanges(token): Promise<ChangeSet> {
      const at = log.length
      if (token === undefined) return { changes: [], syncToken: `v${at}`, fullResyncNeeded: false }
      const from = /^v(\d+)$/.exec(token)
      if (!from || Number(from[1]) > at) return { changes: [], syncToken: `v${at}`, fullResyncNeeded: true }
      return { changes: log.slice(Number(from[1])), syncToken: `v${at}`, fullResyncNeeded: false }
    },
  }
}
