import type { ILLMClient } from '@buildaharness/runtime'
import {
  InMemoryEmailCache, LocalMailProvider, classifyLocalFolder, inferOwnAddress, resolveFolderKinds, syncForWindow,
  type Account, type MailPrivacy, type ReviewWindow, type LocalMailActions, type LocalMailSource, type SettingsStore, type WorkbenchEvent,
} from '@buildaharness/aielia'
import type { SampleMailbox } from './sample-mode'
import { assembleMailbox, modelOf } from './mailbox-assemble'

/** A settings store that lives for the session (the review window and the covered range are re-derived on the next start). */
const sessionSettings = (): SettingsStore => {
  const m = new Map<string, unknown>()
  return { getSetting: async (k: string) => m.get(k), setSetting: async (k: string, v: unknown) => { m.set(k, v) } }
}

export interface LocalMailboxOptions {
  source: LocalMailSource
  /** The mail program's own account ids chosen on the setup screen. */
  accountIds: string[]
  actions?: LocalMailActions
  /** Review window in days (default 30), the same choice the rest of Email offers. */
  windowDays?: ReviewWindow
  /** The user's read switch and exclusions for the chosen account. Absent: reading is on (choosing the account is the consent), nothing excluded. */
  privacy?: MailPrivacy
  factsCheck?: () => boolean
  now?: Date
  /** The app's own model connection. With it the mailbox gets the capabilities (catch-up, spam, rules, to-do, chat); without it the chat says it is not connected. */
  llm?: ILLMClient
  /** Everything the capabilities do (model calls with their prompts, tool calls, results), for the activity panel. */
  onEvent?: (e: WorkbenchEvent) => void
}

/**
 * The live, read-only mailbox over mail already on this computer, in the shape the Email screen shows. Each chosen account gets a provider and a cache,
 * is synced for the review window (a dated query in the program's own index), and its folders and messages are read from the cache. Choosing the account
 * on the setup screen is the consent to read it, so its AI read switch is on when a model is connected, unless the user has switched it off. There is no server to search, so the screen hides that action.
 *
 * With a model, folder names the name table does not know (another language) are resolved once, with the names only, and the owner's own address is
 * inferred from the Sent folder, so "people you have written to" works. The capabilities run on the FIRST chosen account.
 */
export async function createLocalMailbox(o: LocalMailboxOptions): Promise<SampleMailbox> {
  const settings = sessionSettings()
  const mayRead = o.privacy?.aieliaMayRead ?? true
  // With the read switch off the model is not used at all, not even for folder names.
  const llm = mayRead ? o.llm : undefined
  const model = llm ? modelOf(llm) : undefined
  const parts: Array<{ provider: LocalMailProvider; cache: InMemoryEmailCache; suffix: string }> = []
  for (const [i, id] of o.accountIds.entries()) {
    const paths = (await o.source.mailboxes()).filter((b) => b.accountId === id).map((b) => b.path)
    const folderKinds = model ? await resolveFolderKinds(paths, model) : new Map()
    const kindOf = (p: readonly string[]) => { const k = classifyLocalFolder(p); return k === 'custom' ? (folderKinds.get(p.join('/')) ?? 'custom') : k }
    const own = model ? await inferOwnAddress(o.source, id, kindOf) : undefined
    const account: Account = {
      id: `local:${id}`, provider: 'apple_mail', address: own ?? 'this-computer@local', displayName: o.accountIds.length > 1 ? `Mail on this computer (${i + 1})` : 'Mail on this computer',
      aieliaMayRead: model !== undefined, excludedFolders: o.privacy?.excludedFolders ?? [], excludedSenders: o.privacy?.excludedSenders ?? [],
    }
    const provider = new LocalMailProvider({ account, source: o.source, localAccountId: id, folderKinds, ...(o.actions ? { actions: o.actions } : {}) })
    const cache = new InMemoryEmailCache()
    await syncForWindow(provider, cache, settings, o.windowDays ?? 30, { ...(o.now ? { now: o.now } : {}) })
    parts.push({ provider, cache, suffix: o.accountIds.length > 1 ? ` (${i + 1})` : '' })
  }
  return assembleMailbox(parts, { ...(llm ? { llm } : {}), ...(o.factsCheck ? { factsCheck: o.factsCheck } : {}), windowDays: o.windowDays ?? 30, label: 'Apple Mail on this computer.', serverSearch: false, ...(o.actions ? { canMove: () => true } : {}), ...(o.now ? { now: o.now } : {}), ...(o.onEvent ? { onEvent: o.onEvent } : {}) })
}
