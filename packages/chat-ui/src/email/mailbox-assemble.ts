import type { ILLMClient } from '@buildaharness/runtime'
import { assembleMailboxWith, type AssembleMailboxOptions, type MailboxPartOf } from '@buildaharness/runtime/mail'
import { EmailWorkbench, createMailboxEmailApp, resultOf, type MailJobRecorder, type WorkbenchEvent } from '@buildaharness/aielia'
import { filingRuleStorage } from './rule-storage'
import type { SampleMailbox } from './sample-mode'

export type MailboxPart = MailboxPartOf

/** The app's model client as the one-call function the shared mail code takes. The host passes a client already wrapped in the spending cap. */
export const modelOf = (llm: ILLMClient) => async (system: string, user: string): Promise<string> =>
  llm.callChatSync([{ role: 'system', content: system }, { role: 'user', content: user }], { maxTokens: 4000 })

/** What assembling needs: the model client (without it the mailbox is read-only browsing), the review window, the screen's label and the move switch. */
export type AssembleOptions = AssembleMailboxOptions<ILLMClient, WorkbenchEvent>

/**
 * The part every route shares (the runtime's `assembleMailboxWith`): from synced providers and caches to the mailbox the Email screen shows. Apple Mail
 * and every sign-in route end here, so a task behaves the same whichever route the mail came by. This binds the app's own workbench and app.
 */
export const assembleMailbox = (parts: MailboxPartOf[], o: AssembleOptions, record?: MailJobRecorder): Promise<SampleMailbox> =>
  assembleMailboxWith(parts, o, {
    modelOf,
    createWorkbench: ({ model, llm, ...rest }) => new EmailWorkbench({ ...rest, model, claimsClient: llm, ruleStorage: filingRuleStorage(rest.provider.account.id) }),
    createApp: (a) => createMailboxEmailApp({ ...a, ...(record ? { record } : {}) }),
    askApp: async (app, question, context) => {
      const job = app.start('ask', { question, ...(context?.open ? { open: context.open } : {}), ...(context?.history ? { history: context.history } : {}), ...(context?.abilities ? { abilities: context.abilities } : {}), ...(context?.tasks ? { tasks: true } : {}), ...(context?.propose === false ? { propose: false } : {}) })
      context?.signal?.addEventListener('abort', () => job.stop('soft'), { once: true })
      return resultOf(job)
    },
    notConnectedReply: 'Aielia\'s mail chat is not connected to a model here, so it cannot answer about this mailbox. You can still read and search it.',
  })
