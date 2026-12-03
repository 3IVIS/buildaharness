// The logic lives in @buildaharness/runtime/mail (through ../mail-contract.ts); this file keeps the old import path. The move proposal stays here: it is bound to this app's action log and organising session.
import { JUNK_SYSTEM_PROMPT as shared_JUNK_SYSTEM_PROMPT } from '../mail-contract.js'
/** The prompt text is the one in the mail contract; declared here so the spend-type scan sees it. */
export const JUNK_SYSTEM_PROMPT = shared_JUNK_SYSTEM_PROMPT
import type { JunkVerdict } from '../mail-contract.js'
import type { Account } from './model.js'
import { previewChange, type ActionContext } from './action-log.js'
import type { OrganiseSession, PendingChange } from './organise-tools.js'

export {
  JunkVerdictSchema,
  InMemoryJunkStore,
  overrideJunk,
  learnJunkSignals,
  exactJunkVerdict,
  parseJunkAnswer,
  newestInboundSender,
  classifyJunk,
} from '../mail-contract.js'
export type {
  JunkVerdict,
  JunkStore,
  JunkSignals,
  LearnJunkOptions,
  JunkModel,
  ClassifyJunkOptions,
  ClassifyJunkResult,
} from '../mail-contract.js'

// ---------- the proposal ----------

export interface JunkProposal { pending?: PendingChange; threads: string[]; reason?: 'no_junk_folder' | 'nothing_to_move' | 'over_ceiling' }

/**
 * Put the likely-spam threads up for the user as ONE move to Junk, always as a preview (never applied here). The user accepts it through
 * `confirmPending`; it is logged and can be undone like any change. Mail already in Junk is left alone.
 */
export async function proposeJunkMoves(verdicts: readonly JunkVerdict[], ctx: { account: Pick<Account, 'id'>; action: ActionContext; session: OrganiseSession }): Promise<JunkProposal> {
  const folders = await ctx.action.cache.getFolders(ctx.account.id)
  const junk = folders.find((f) => f.kind === 'junk')
  const wanted = verdicts.filter((v) => v.verdict === 'likely_spam')
  if (!junk) return { threads: [], reason: 'no_junk_folder' }
  const ids: string[] = []
  const threads: string[] = []
  for (const v of wanted) {
    const msgs = (await ctx.action.cache.queryMessages({ threadId: v.threadId }, { offset: 0, limit: 200 })).items.filter((m) => m.accountId === ctx.account.id && !m.folderIds.includes(junk.id))
    if (msgs.length === 0) continue
    ids.push(...msgs.map((m) => m.id)); threads.push(v.threadId)
  }
  if (ids.length === 0) return { threads: [], reason: 'nothing_to_move' }
  const change = { type: 'move', folderId: junk.id } as const
  const preview = await previewChange(ctx.action, change, ids)
  if (preview.rows.length === 0) return { threads: [], reason: 'nothing_to_move' }
  if (preview.overCeiling) return { threads, reason: 'over_ceiling' }
  const pending = ctx.session.add({ tool: 'mail_move', change, messageIds: preview.rows.map((r) => r.messageId), preview, reason: 'bulk' })
  return { pending, threads }
}
