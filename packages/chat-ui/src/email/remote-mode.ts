import type { ILLMClient } from '@buildaharness/runtime'
import { InMemoryEmailCache, syncForWindow, type EmailProvider, type ReviewWindow, type SettingsStore, type WorkbenchEvent } from '@buildaharness/aielia'
import { assembleMailbox } from './mailbox-assemble'
import type { SampleMailbox } from './sample-mode'

const sessionSettings = (): SettingsStore => {
  const m = new Map<string, unknown>()
  return { getSetting: async (k: string) => m.get(k), setSetting: async (k: string, v: unknown) => { m.set(k, v) } }
}

export interface RemoteMailboxOptions {
  /** A provider for a signed-in account (IMAP, Graph, Gmail), already wrapped in `GuardedProvider` so a switched-off action is refused before it reaches the server. */
  provider: EmailProvider
  /** What the screen calls this mailbox, for example "Fastmail: me@example.org". */
  label: string
  windowDays?: ReviewWindow
  factsCheck?: () => boolean
  now?: Date
  llm?: ILLMClient
  /** The account's move switch, read each time. */
  canMove?: () => boolean
  onEvent?: (e: WorkbenchEvent) => void
  /** Called as the first sync runs, so the screen can show it is working. */
  onProgress?: (done: number, total: number) => void
}

/**
 * The live mailbox for a signed-in account, in the same shape as the Apple Mail one: sync the review window into a cache, then hand over to the shared
 * `assembleMailbox`. The account's read switch decides whether the capabilities (and so the model) see this mailbox at all: with it off the mailbox
 * can be read and searched but no mail text goes to the model.
 */
export async function createRemoteMailbox(o: RemoteMailboxOptions): Promise<SampleMailbox> {
  const cache = new InMemoryEmailCache()
  await syncForWindow(o.provider, cache, sessionSettings(), o.windowDays ?? 30, { ...(o.now ? { now: o.now } : {}) })
  const llm = o.provider.account.aieliaMayRead ? o.llm : undefined
  return assembleMailbox([{ provider: o.provider, cache, suffix: '' }], { ...(llm ? { llm } : {}), ...(o.factsCheck ? { factsCheck: o.factsCheck } : {}), windowDays: o.windowDays ?? 30, label: o.label, serverSearch: true, ...(o.canMove ? { canMove: o.canMove } : {}), ...(o.now ? { now: o.now } : {}), ...(o.onEvent ? { onEvent: o.onEvent } : {}) })
}
