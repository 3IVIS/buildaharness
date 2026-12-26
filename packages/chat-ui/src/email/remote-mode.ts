import type { ILLMClient } from '@buildaharness/runtime'
import { createRemoteMailboxWith, type RemoteMailboxOptionsOf } from '@buildaharness/runtime/mail'
import type { MailJobRecorder, WorkbenchEvent } from '@buildaharness/aielia'
import { assembleMailbox } from './mailbox-assemble'
import type { SampleMailbox } from './sample-mode'

/** The options of a signed-in mailbox (a provider already wrapped in `GuardedProvider`, the label the screen shows, the model connection and the account's move switch). */
export type RemoteMailboxOptions = RemoteMailboxOptionsOf<ILLMClient, WorkbenchEvent>

/**
 * The live mailbox for a signed-in account, in the same shape as the Apple Mail one: sync the review window into a cache, then hand over to the shared
 * `assembleMailbox`. The account's read switch decides whether the capabilities (and so the model) see this mailbox at all: with it off the mailbox
 * can be read and searched but no mail text goes to the model.
 */
export const createRemoteMailbox = ({ record, ...o }: RemoteMailboxOptions & { record?: MailJobRecorder }): Promise<SampleMailbox> =>
  createRemoteMailboxWith(o, (parts, options) => assembleMailbox(parts, options, record))
