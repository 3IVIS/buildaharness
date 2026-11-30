// The catch-up review as registered nodes. Each wraps a function email/ already has; no behaviour is written twice.
// Mail text reaches the model only through the select node, whose text is the F8 choke point's wrapped form.
import { z } from 'zod'
import { createRegistry, defineNode, type NodeDeclaration } from '@buildaharness/nodes'
import type { EmailCache } from '../email/cache.js'
import { loadThread, threadsToReview } from '../email/catch-up.js'
import type { Account, Thread } from '../email/model.js'
import { parseTriageAnswer, prepareTriage, recordTriage, TRIAGE_SYSTEM_PROMPT, triageUserMessage, type TriageStore } from '../email/triage.js'

/** What the mail nodes need from a surface. */
export interface MailReviewPort {
  account: Account
  cache: EmailCache
  store: TriageStore
}

declare module '@buildaharness/nodes' {
  interface NodePorts {
    mail: MailReviewPort
  }
}

// exported and run in all four by adapter/tests/test_export_mail_catch_up.py
const exported = { langgraph: 'full', crewai: 'full', mastra: 'full', microsoft_agent_framework: 'full' } as const
const common = { version: 1, approval: 'none', events: [], support: { ...exported } } satisfies Partial<NodeDeclaration>

export const selectForReview = defineNode({
  ...common,
  id: 'mail.review-select',
  description: 'The threads of the window that have no triage record yet, newest first, in batches ready for a model.',
  kind: 'code',
  effects: { level: 'read', network: [], storage: ['mail cache', 'triage records'] },
  budget: { modelCalls: 0, timeMs: 600_000 },
  input: z.object({ since: z.string().optional(), batchSize: z.number().int().positive() }),
  output: z.object({
    // `threads` counts the batch's threads before the ones that may not be read are left out
    batches: z.array(z.object({ ids: z.array(z.string()), text: z.string(), threads: z.number() })),
    // the sizes of batches with nothing that may be sent: settled without a call
    unsent: z.array(z.number()),
  }),
  failure: 'closed',
  ports: ['mail'],
  run: async ({ since, batchSize }, { ports: { mail } }) => {
    const threads = await threadsToReview({ account: mail.account, cache: mail.cache, ...(since ? { since } : {}) })
    const folders = await mail.cache.getFolders(mail.account.id)
    const pending: Thread[] = []
    for (const t of threads) if (!(await mail.store.get(t.id))) pending.push(t)
    const batches: { ids: string[]; text: string; threads: number }[] = []
    const unsent: number[] = []
    for (let i = 0; i < pending.length; i += batchSize) {
      const chunk = pending.slice(i, i + batchSize)
      const items = await Promise.all(chunk.map((t) => loadThread(mail.cache, t, mail.account.id)))
      const { sendable } = await prepareTriage(items, { account: mail.account, folders, store: mail.store })
      if (sendable.length) batches.push({ ids: sendable.map((s) => s.id), text: triageUserMessage(sendable), threads: chunk.length })
      else unsent.push(chunk.length)
    }
    return { batches, unsent }
  },
})

const Entry = z.object({
  threadId: z.string(),
  category: z.enum(['person', 'newsletter', 'receipt', 'notification', 'calendar', 'promotion', 'other']),
  needsReply: z.boolean(),
  priority: z.enum(['high', 'normal', 'low']),
  urgency: z.enum(['now', 'soon', 'later', 'none']),
  dueDate: z.string().optional(),
  reason: z.string(),
  waitingOn: z.object({ address: z.string(), name: z.string().optional() }).optional(),
})

export const triage = defineNode({
  ...common,
  id: 'mail.triage',
  description: 'Decides, for each thread of a batch, its category, whether it needs a reply and how soon.',
  kind: 'model',
  effects: { level: 'none', network: [], storage: [] },
  budget: { modelCalls: 1, timeMs: 300_000 },
  prompts: { system: { version: 1, text: TRIAGE_SYSTEM_PROMPT, slots: [] } },
  answer: { system: 'system', user: 'text', list: 'triage', output: 'entries', maxTokens: 8192 },
  // already wrapped by the choke point when it gets here
  trust: { text: 'untrusted_external_content' },
  input: z.object({ text: z.string() }),
  output: z.object({ entries: z.array(Entry) }),
  failure: 'closed',
  ports: ['model'],
  run: async ({ text }, { ports, prompt }) => {
    const answer = await ports.model.callChatSync([
      { role: 'system', content: prompt('system') },
      { role: 'user', content: text },
    ])
    const entries = parseTriageAnswer(answer)
    if (!entries.length) throw new Error('the answer held no usable entry')
    return { entries }
  },
})

export const recordReview = defineNode({
  ...common,
  id: 'mail.review-record',
  description: 'Writes the triage records of one batch. Never over a correction the user made.',
  kind: 'code',
  effects: { level: 'reversible', network: [], storage: ['triage records'] },
  budget: { modelCalls: 0, timeMs: 60_000 },
  input: z.object({ ids: z.array(z.string()), entries: z.array(Entry) }),
  output: z.object({ written: z.array(z.string()), unanswered: z.array(z.string()) }),
  failure: 'closed',
  ports: ['mail', 'clock'],
  run: async ({ ids, entries }, { ports: { mail, clock } }) => {
    const recorded = await recordTriage(ids, entries, mail.store, () => new Date(clock.now()).toISOString())
    return { written: recorded.written.map((t) => t.threadId), unanswered: recorded.unanswered }
  },
})

export const mailReviewNodes = createRegistry([selectForReview, triage, recordReview])
