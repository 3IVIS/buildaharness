import { EmailWorkbench, type EmailProvider, type InMemoryEmailCache, type Message, type WorkbenchEvent } from '@buildaharness/aielia'
import type { SampleMailbox } from './sample-mode'

export interface MailboxPart { provider: EmailProvider; cache: InMemoryEmailCache; suffix: string }

export interface AssembleOptions {
  /** One model call: system prompt and user text in, the answer out. Without it the mailbox is read-only browsing and the chat says it is not connected. */
  model?: (system: string, user: string) => Promise<string>
  windowDays: 7 | 30 | 90 | 365 | 'all'
  label: string
  /** True when the server can be asked to search (remote accounts). False for a local program's store. */
  serverSearch: boolean
  /** Whether confirmed moves may be made now. Absent: the mailbox is read-only. */
  canMove?: () => boolean
  now?: Date
  onEvent?: (e: WorkbenchEvent) => void
  /** Review mail as a flow of registered nodes (the `mailCatchUpFlow` setting). */
  catchUpFlow?: boolean
}

/**
 * The part every route shares: from synced providers and caches to the mailbox the Email screen shows (folders, inbox, one folder's messages, the
 * workbench with the capabilities, the chat). Apple Mail and every sign-in route end here, so a task behaves the same whichever route the mail came by.
 * The capabilities run on the FIRST part.
 */
export async function assembleMailbox(parts: MailboxPart[], o: AssembleOptions): Promise<SampleMailbox> {
  const folders = (await Promise.all(parts.map(async (p) => (await p.cache.getFolders(p.provider.account.id)).map((f) => ({ ...f, name: `${f.name}${p.suffix}` }))))).flat()
  const cacheOf = new Map(folders.map((f) => [f.id, parts.find((p) => p.provider.account.id === f.accountId)!.cache] as const))
  const loadFolder = async (folderId: string): Promise<Message[]> => {
    const cache = cacheOf.get(folderId)
    return cache ? (await cache.queryMessages({ folderId }, { offset: 0, limit: 500 })).items : []
  }
  const inboxes = folders.filter((f) => f.kind === 'inbox')
  const inbox = (await Promise.all(inboxes.map((f) => loadFolder(f.id)))).flat().sort((a, b) => b.date.localeCompare(a.date))
  const first: EmailProvider = parts[0]!.provider
  let workbench: EmailWorkbench | undefined
  if (o.model) {
    workbench = new EmailWorkbench({ provider: first, cache: parts[0]!.cache, model: o.model, window: o.windowDays, ...(o.catchUpFlow ? { catchUpFlow: true } : {}), ...(o.onEvent ? { onEvent: o.onEvent } : {}), ...(o.now ? { now: () => o.now!.toISOString() } : {}) })
    await workbench.refresh()
  }
  const wb = workbench
  return {
    provider: first, folders, inbox, todo: [], spam: [],
    live: { label: o.label, serverSearch: o.serverSearch },
    ...(o.windowDays === 'all' ? {} : { windowDays: o.windowDays }),
    loadFolder,
    ...(wb ? { workbench: wb } : {}),
    ...(o.canMove ? { canMove: o.canMove } : {}),
    ask: wb
      ? async (text: string) => {
          const a = await wb.ask(text)
          return { reply: a.cited.length ? `${a.reply}\n\nFrom: ${a.cited.map((c) => c.subject).join('; ')}` : a.reply, model: 'app' }
        }
      : async () => ({ reply: 'Aielia\'s mail chat is not connected to a model here, so it cannot answer about this mailbox. You can still read and search it.', model: 'local' }),
  }
}
