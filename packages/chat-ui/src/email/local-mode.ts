import { createLocalMailboxWith, type LocalMailboxOptionsOf } from '@buildaharness/runtime/mail'
import type { ILLMClient } from '@buildaharness/runtime'
import type { MailJobRecorder, WorkbenchEvent } from '@buildaharness/aielia'
import type { SampleMailbox } from './sample-mode'
import { assembleMailbox, modelOf } from './mailbox-assemble'

/** The options of a local mailbox. `llm` is the app's own model connection: with it the mailbox gets the capabilities (catch-up, spam, rules, to-do, chat); without it the chat says it is not connected. `onEvent` gets everything the capabilities do (the trace, not what the person is shown). */
export type LocalMailboxOptions = LocalMailboxOptionsOf<ILLMClient, WorkbenchEvent>

/**
 * The live, read-only mailbox over mail already on this computer, in the shape the Email screen shows (the runtime's `createLocalMailboxWith`, bound to
 * the app's own workbench). Each chosen account gets a provider and a cache, is synced for the review window, and read from the cache. Choosing the
 * account on the setup screen is the consent to read it, so its AI read switch is on when a model is connected, unless the user has switched it off.
 * There is no server to search, so the screen hides that action. The capabilities run on the FIRST chosen account.
 */
export const createLocalMailbox = ({ record, ...o }: LocalMailboxOptions & { record?: MailJobRecorder }): Promise<SampleMailbox> => createLocalMailboxWith(o, {
  // The one call made here, not through the app, reads folder names.
  modelOf: (llm: ILLMClient) => { const model = modelOf(llm); return record ? (system: string, user: string) => record('folders', () => model(system, user)) : model },
  assemble: (parts, options) => assembleMailbox(parts, options, record),
})
