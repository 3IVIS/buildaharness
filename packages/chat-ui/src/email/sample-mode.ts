import { createSampleMode, type ILLMClient } from '@buildaharness/runtime'
import { createMailboxActions, type MailboxActions, type MailChatContext, type MailTaskRequest, type MailProposal } from '@buildaharness/runtime/mail'
import { FakeEmailProvider, InMemoryEmailCache, OfflineEmailSession, createMailboxEmailApp, type MailboxEmailApp, type EmailProvider, generateSyntheticMailbox, type Folder, type Message, type ScoredTodo } from '@buildaharness/aielia'

/** The backend name of the sample: what a failed step reads to say "this is a sample" rather than "check your key". */
export const SAMPLE_BACKEND = 'sample'

/** What the page says wherever a model would have answered. */
export const SAMPLE_MESSAGE = 'This is only a sample mailbox, so Aielia is not answering here. Connect your mail and your AI to try this on your own mail'

/** The sample mode (shared `createSampleMode`): the refusing model client, the immediate chat answer and the backend test. */
const mode = createSampleMode({ backend: SAMPLE_BACKEND, message: SAMPLE_MESSAGE })

/** A model client that never reaches a model: every call refuses with the sample message. Nothing leaves the browser. */
export const sampleLlm = (): ILLMClient => mode.llm()

export interface SampleMailbox {
  provider: EmailProvider
  llm?: ILLMClient
  folders: Folder[]
  /** The Inbox, newest first. */
  inbox: Message[]
  /** Set when this is a real mailbox read from the mail already on this computer, not the invented sample. */
  /** Live mailboxes: how many days of mail were downloaded (absent when everything was, or for the sample). A task asked for a longer period covers only this much. */
  windowDays?: number
  /** Live mailboxes: a model is connected but this account's read switch is off, so the AI is not used. */
  readOff?: true
  live?: { label: string; /** False for mail read from a local program: there is no server to ask. */ serverSearch: boolean }
  /** Live mailboxes only: the messages of one folder, newest first. */
  loadFolder?: (folderId: string) => Promise<Message[]>
  /** The to-do list of the sample, from the generator's own labels (no model is called). */
  todo: ScoredTodo[]
  /** Mail the sample judges probably spam, with the reason (from the generator's labels; no model is called). */
  spam: Array<{ threadId: string; subject: string; sender: string; reason: string }>
  /**
   * What the screen can have done with this mailbox (the shared app interface). Server search always; catch-up, spam, rules, to-do, ask, draft and
   * confirmed filing moves only on a live mailbox with a model (`describe()` says which). Nothing here sends mail.
   */
  app: MailboxEmailApp
  /** What the person does from the screen (archive, trash, mark read, undo), and what each account allows. */
  actions: MailboxActions
  /** The time the invented mailbox stands at; a real mailbox uses the clock. */
  now?: string
  /** Set only for the invented mailbox: nothing is ever really sent from it, and the screen says so. */
  sample?: boolean
  /** Whether confirmed moves may be made now (the account's move switch, and a way to carry them out). */
  canMove?: () => boolean
  /** A chat message is answered at once with the sample message; nothing is recorded. */
  ask: (text: string, context?: MailChatContext) => Promise<{ reply: string; model: string; cited?: Array<{ threadId: string; subject: string }>; proposal?: MailProposal; task?: MailTaskRequest }>
}

/**
 * The sample mailbox: the invented synthetic mailbox over the in-memory fake provider (no network, nothing stored in this browser), where reading
 * works and everything that would call a model says it is a sample.
 */
export async function createSampleMailbox(): Promise<SampleMailbox> {
  // Dated from today, so a first visit does not open on mail that is months old.
  const now = new Date().toISOString()
  const mailbox = generateSyntheticMailbox({ now })
  const provider = new FakeEmailProvider(mailbox)
  const session = new OfflineEmailSession({ mailbox, now: () => now })
  await session.catchUp('all')
  const todo = (await session.todo()).items
  const likely = (await session.spam()).likely
  const spam = likely.map((v) => {
    const t = mailbox.threads.find((x) => x.id === v.threadId)
    const m = mailbox.messages.find((x) => x.threadId === v.threadId)
    return { threadId: v.threadId, subject: t?.subject ?? v.threadId, sender: m?.from.address ?? '', reason: v.reason }
  })
  const folders = await provider.listFolders()
  const inboxFolder = folders.find((f) => f.kind === 'inbox')
  const page = inboxFolder ? await provider.listMessages(inboxFolder.id, { limit: 200 }) : { items: [] as Message[] }
  const inbox = [...page.items].sort((a, b) => b.date.localeCompare(a.date))
  // The screen reads folders from a cache, as a connected mailbox does, so what is archived or deleted here shows where it went.
  const cache = new InMemoryEmailCache()
  await cache.upsertFolders(folders)
  for (const f of folders) await cache.upsertMessages((await provider.listMessages(f.id, { limit: 500 })).items)
  const loadFolder = async (folderId: string): Promise<Message[]> => (await cache.queryMessages({ folderId }, { offset: 0, limit: 500 })).items
  const actions = createMailboxActions({ parts: [{ provider, cache }], switches: () => ({ move: true, send: true }) })
  return { provider, llm: sampleLlm(), folders, inbox, todo, spam, loadFolder, actions, sample: true, now, app: createMailboxEmailApp({ provider }), ask: async () => mode.answer() }
}
