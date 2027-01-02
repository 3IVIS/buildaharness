// The live mailbox an Email screen shows, assembled from synced providers and caches: the merged folders, the inbox, one folder's messages, the
// app with the capabilities and the chat. The local program's route (a mail program's own index, one provider per chosen account) and the signed-in
// route (one provider) both end in `assembleMailboxWith`, so a task behaves the same whichever route the mail came by. The model client, the
// workbench and the app are ports (the app's own types); what is read, in what order and under which privacy switch is decided here.
// No `node:*`, no DOM. Shared part (parts.mailbox_assembly).
import { createMemorySettingsStore } from '../parts/settings-store'
import { omitUndefined } from '../parts/app-assembly'
import { InMemoryEmailCache, type EmailCache } from './mail-cache'
import type { Account, Folder, Message } from './model'
import type { EmailProvider } from './provider'
import { syncForWindow, type ReviewWindow } from './mail-review-window'
import { classifyLocalFolder, inferOwnAddress, resolveFolderKinds, type LocalMailSource } from './providers/local-source'
import { LocalMailProvider, type LocalMailActions } from './providers/local-mail'
import type { ModelFn } from './mail-workbench'
import type { MailPrivacy } from './privacy'
import { createMailboxActions, type MailboxActions } from './mail-change'
import type { MailChatContext, MailTaskRequest } from './mail-workbench'
import type { MailProposal } from './mail-chat-proposal'
import { messages } from '../i18n'

const english = {
  readOff: 'Aielia is not allowed to read this account’s mail yet, so nothing was sent to the AI. Turn on “Let Aielia read this mail” to ask about it.',
}
const t = messages('runtime.mail-mailbox', english)

/** What the chat says for an account whose read switch is off. */
export const READ_OFF_REPLY = 'Aielia is not allowed to read this account’s mail yet, so nothing was sent to the AI. Turn on “Let Aielia read this mail” to ask about it.'

/** A conversation an answer rests on, so the screen can link to it. */
export interface MailCitation { threadId: string; subject: string }

export interface MailboxPartOf<P extends EmailProvider = EmailProvider> { provider: P; cache: EmailCache; suffix: string }

export interface AssembleMailboxOptions<L, E = unknown> {
  /** The model connection. Without it the mailbox is read-only browsing and the chat says it is not connected. */
  llm?: L
  /** A model is connected but the account's read switch is off: the model was withheld, and the screen offers to switch it on. */
  readOff?: boolean
  /** The user's "check the facts of a draft" setting, read at each draft. */
  factsCheck?: () => boolean
  windowDays: ReviewWindow
  label: string
  /** True when the server can be asked to search (remote accounts). False for a local program's store. */
  serverSearch: boolean
  /** Whether confirmed moves may be made now. Absent: the mailbox is read-only. */
  canMove?: () => boolean
  /** The account's send switch, read each time. Absent: nothing is sent from this mailbox. */
  canSend?: () => boolean
  now?: Date
  onEvent?: (e: E) => void
}

/** The mailbox as the screen shows it, without the sample-only fields. */
export interface AssembledMailbox<App> {
  provider: EmailProvider
  folders: Folder[]
  inbox: Message[]
  todo: never[]
  spam: never[]
  live: { label: string; serverSearch: boolean }
  windowDays?: number
  /** Set when the AI is not used because this account's read switch is off. */
  readOff?: true
  loadFolder: (folderId: string) => Promise<Message[]>
  app: App
  canMove?: () => boolean
  /** What the person does from the screen: archive, trash, mark read, undo. */
  actions: MailboxActions
  /** A chat message, with what it is about (the open message, the earlier turns) and a signal that stops it. */
  ask: (text: string, context?: MailChatContext) => Promise<{ reply: string; model: string; cited?: MailCitation[]; proposal?: MailProposal; task?: MailTaskRequest }>
}

export interface MailboxAssemblyPorts<L, E, WB extends { refresh(): Promise<unknown> }, App> {
  /** The model client as a one-call function. */
  modelOf(llm: L): ModelFn
  /** The workbench over the FIRST part's provider and cache; `now` is given as a function returning an ISO instant. */
  createWorkbench(a: { provider: EmailProvider; cache: EmailCache; model: ModelFn; llm: L; factsCheck?: () => boolean; window: ReviewWindow; onEvent?: (e: E) => void; now?: () => string }): WB
  createApp(a: { provider: EmailProvider; workbench?: WB }): App
  /** Asks the app's `ask` capability; the answer's reply and the subjects it cites. */
  askApp(app: App, question: string, context?: MailChatContext): Promise<{ reply: string; cited: readonly MailCitation[]; proposal?: MailProposal; task?: MailTaskRequest }>
  /** What the chat says when no model is connected. */
  notConnectedReply: string
}

/** From synced providers and caches to the mailbox the Email screen shows. The capabilities run on the FIRST part. */
export async function assembleMailboxWith<L, E, WB extends { refresh(): Promise<unknown> }, App>(
  parts: MailboxPartOf[],
  options: AssembleMailboxOptions<L, E>,
  ports: MailboxAssemblyPorts<L, E, WB, App>,
): Promise<AssembledMailbox<App>> {
  const folders = (await Promise.all(parts.map(async (p) => (await p.cache.getFolders(p.provider.account.id)).map((f) => ({ ...f, name: `${f.name}${p.suffix}` }))))).flat()
  const cacheOf = new Map(folders.map((f) => [f.id, parts.find((p) => p.provider.account.id === f.accountId)!.cache] as const))
  const loadFolder = async (folderId: string): Promise<Message[]> => {
    const cache = cacheOf.get(folderId)
    return cache ? (await cache.queryMessages({ folderId }, { offset: 0, limit: 500 })).items : []
  }
  const inboxes = folders.filter((f) => f.kind === 'inbox')
  const inbox = (await Promise.all(inboxes.map((f) => loadFolder(f.id)))).flat().sort((a, b) => b.date.localeCompare(a.date))
  const first: EmailProvider = parts[0]!.provider
  let workbench: WB | undefined
  if (options.llm) {
    workbench = ports.createWorkbench({
      provider: first, cache: parts[0]!.cache, model: ports.modelOf(options.llm), llm: options.llm, ...(options.factsCheck ? { factsCheck: options.factsCheck } : {}), window: options.windowDays,
      ...(options.onEvent ? { onEvent: options.onEvent } : {}), ...(options.now ? { now: () => options.now!.toISOString() } : {}),
    })
    await workbench.refresh()
  }
  const wb = workbench
  const app = ports.createApp({ provider: first, ...(wb ? { workbench: wb } : {}) })
  const actions = createMailboxActions({
    parts,
    switches: () => ({ move: options.canMove?.() ?? false, send: options.canSend?.() ?? false }),
    // The tasks and the chat work from their own reading of the cache, so it is read again after a change.
    onChanged: () => { void (wb?.refresh())?.catch(() => undefined) },
  })
  return {
    actions,
    provider: first, folders, inbox, todo: [], spam: [],
    live: { label: options.label, serverSearch: options.serverSearch },
    ...(options.windowDays === 'all' ? {} : { windowDays: options.windowDays }),
    ...(options.readOff ? { readOff: true as const } : {}),
    loadFolder,
    app,
    ...(options.canMove ? { canMove: options.canMove } : {}),
    ask: wb
      ? async (text: string, context?: MailChatContext) => {
          const a = await ports.askApp(app, text, context)
          return { reply: a.reply, model: 'app', ...(a.cited.length ? { cited: [...a.cited] } : {}), ...(a.proposal ? { proposal: a.proposal } : {}), ...(a.task ? { task: a.task } : {}) }
        }
      : async () => ({ reply: options.readOff ? t('readOff') : ports.notConnectedReply, model: 'local' }),
  }
}

// ---- mail already on this computer

export interface LocalMailboxOptionsOf<L, E = unknown> {
  source: LocalMailSource
  /** The mail program's own account ids chosen on the setup screen. */
  accountIds: string[]
  actions?: LocalMailActions
  /** Review window in days (default 30). */
  windowDays?: ReviewWindow
  /** The user's read switch and exclusions for the chosen account. Absent: reading is off, so no text goes to the model. */
  privacy?: MailPrivacy
  factsCheck?: () => boolean
  now?: Date
  llm?: L
  onEvent?: (e: E) => void
}

/**
 * The live, read-only mailbox over mail already on this computer. Each chosen account gets a provider and a cache, is synced for the review window
 * and read from the cache. The model is used only when the user has switched reading on for the account; until then it is not used at all, not even
 * for folder names. With a model, folder names the name table does not know are
 * resolved once with the names only, and the owner's own address is inferred from the Sent folder. The capabilities run on the FIRST chosen account.
 */
export async function createLocalMailboxWith<L, E, R>(
  options: LocalMailboxOptionsOf<L, E>,
  ports: { modelOf(llm: L): ModelFn; assemble(parts: MailboxPartOf[], options: AssembleMailboxOptions<L, E>): Promise<R> },
): Promise<R> {
  // Lives for the session: the review window and the covered range are re-derived on the next start.
  const settings = createMemorySettingsStore()
  const mayRead = options.privacy?.aieliaMayRead ?? false
  const llm = mayRead ? options.llm : undefined
  const model = llm ? ports.modelOf(llm) : undefined
  const parts: MailboxPartOf<LocalMailProvider>[] = []
  for (const [i, id] of options.accountIds.entries()) {
    const paths = (await options.source.mailboxes()).filter((b) => b.accountId === id).map((b) => b.path)
    const folderKinds = model ? await resolveFolderKinds(paths, model, options.privacy?.excludedFolders ?? []) : new Map()
    const kindOf = (p: readonly string[]) => { const k = classifyLocalFolder(p); return k === 'custom' ? (folderKinds.get(p.join('/')) ?? 'custom') : k }
    const own = model ? await inferOwnAddress(options.source, id, kindOf) : undefined
    const account: Account = {
      id: `local:${id}`, provider: 'apple_mail', address: own ?? 'this-computer@local', displayName: options.accountIds.length > 1 ? `Mail on this computer (${i + 1})` : 'Mail on this computer',
      aieliaMayRead: model !== undefined, excludedFolders: options.privacy?.excludedFolders ?? [], excludedSenders: options.privacy?.excludedSenders ?? [],
    }
    const provider = new LocalMailProvider(omitUndefined({ account, source: options.source, localAccountId: id, folderKinds, actions: options.actions }))
    const cache = new InMemoryEmailCache()
    await syncForWindow(provider, cache, settings, options.windowDays ?? 30, omitUndefined({ now: options.now }))
    parts.push({ provider, cache, suffix: options.accountIds.length > 1 ? ` (${i + 1})` : '' })
  }
  // Options that are not set are left out (`omitUndefined`), so the mailbox's own defaults apply.
  return ports.assemble(parts, omitUndefined({ llm, readOff: !mayRead && options.llm !== undefined ? true : undefined, factsCheck: options.factsCheck, windowDays: options.windowDays ?? 30, label: 'Apple Mail on this computer.', serverSearch: false, canMove: options.actions ? () => true : undefined, now: options.now, onEvent: options.onEvent }))
}

// ---- a signed-in account

export interface RemoteMailboxOptionsOf<L, E = unknown> {
  /** A provider for a signed-in account (IMAP, Graph, Gmail), already wrapped in `GuardedProvider` so a switched-off action is refused before it reaches the server. */
  provider: EmailProvider
  /** What the screen calls this mailbox, for example "Fastmail: me@example.org". */
  label: string
  windowDays?: ReviewWindow
  factsCheck?: () => boolean
  now?: Date
  llm?: L
  /** The account's move switch, read each time. */
  canMove?: () => boolean
  /** The account's send switch, read each time. */
  canSend?: () => boolean
  onEvent?: (e: E) => void
  /** Called as the first sync runs, so the screen can show it is working. */
  onProgress?: (done: number, total: number) => void
}

/** The live mailbox for a signed-in account: sync the review window into a cache, then assemble. The account's read switch decides whether the model sees this mailbox at all. */
export async function createRemoteMailboxWith<L, E, R>(
  options: RemoteMailboxOptionsOf<L, E>,
  assemble: (parts: MailboxPartOf[], options: AssembleMailboxOptions<L, E>) => Promise<R>,
): Promise<R> {
  const cache = new InMemoryEmailCache()
  await syncForWindow(options.provider, cache, createMemorySettingsStore(), options.windowDays ?? 30, omitUndefined({ now: options.now }))
  const llm = options.provider.account.aieliaMayRead ? options.llm : undefined
  return assemble([{ provider: options.provider, cache, suffix: '' }], omitUndefined({ llm, readOff: !options.provider.account.aieliaMayRead && options.llm !== undefined ? true : undefined, factsCheck: options.factsCheck, windowDays: options.windowDays ?? 30, label: options.label, serverSearch: true, canMove: options.canMove, canSend: options.canSend, now: options.now, onEvent: options.onEvent }))
}
