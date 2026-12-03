// The matching, learning and lifecycle of filing rules live in @buildaharness/runtime/mail (through ../mail-contract.ts); this file keeps the old import path. Applying a rule to mail runs through this app's organising path (policy gate, per-turn ceiling, action log) and undoes through its action log, so those three functions stay here.
import { RULE_PROPOSE_SYSTEM_PROMPT as shared_RULE_PROPOSE_SYSTEM_PROMPT, RULE_JUDGE_SYSTEM_PROMPT as shared_RULE_JUDGE_SYSTEM_PROMPT } from '../mail-contract.js'
/** The prompt text is the one in the mail contract; declared here so the spend-type scan sees it. */
export const RULE_PROPOSE_SYSTEM_PROMPT = shared_RULE_PROPOSE_SYSTEM_PROMPT
/** The prompt text is the one in the mail contract; declared here so the spend-type scan sees it. */
export const RULE_JUDGE_SYSTEM_PROMPT = shared_RULE_JUDGE_SYSTEM_PROMPT
import { pauseRule, matchActiveRules, RuleStore, type RuleGate, type RuleMatchDeps, type RuleMatches, type RescanFinding } from '../mail-contract.js'
import { previewChange, undoAction, type ActionContext, type EmailChange } from './action-log.js'
import type { Account, FilingAction, Message } from './model.js'
import { runMailOrganiseTool, type MailOrganiseToolName, type OrganiseDeps, type PendingChange } from './organise-tools.js'

export {
  RULE_PAUSE_AFTER_CORRECTIONS,
  RuleStore,
  ruleKey,
  isExactRule,
  exactMatch,
  learnExactRules,
  proposeDescribedRules,
  proposeRules,
  proposeUserStatedRule,
  approveRule,
  pauseRule,
  rejectRule,
  describeRule,
  matchActiveRules,
  recordUserMove,
  markFiledNeedsAction,
} from '../mail-contract.js'
export type {
  RuleModel,
  FilingRecord,
  RuleCorrection,
  RuleLeak,
  LearnOptions,
  ProposeDescribedOptions,
  RuleMatchDeps,
  RuleMatches,
  CorrectionResult,
  RescanFinding,
} from '../mail-contract.js'

const TOOL_OF: Record<FilingAction['type'], MailOrganiseToolName> = { move: 'mail_move', label: 'mail_label', mark_read: 'mail_mark_read', archive: 'mail_archive' }

async function changeFor(ctx: ActionContext, account: Pick<Account, 'id'>, a: FilingAction): Promise<EmailChange | undefined> {
  switch (a.type) {
    case 'move': return a.target ? { type: 'move', folderId: a.target } : undefined
    case 'label': return a.target ? { type: 'label', folderId: a.target, add: true } : undefined
    case 'mark_read': return { type: 'read', read: true }
    case 'archive': {
      const f = (await ctx.cache.getFolders(account.id)).find((x) => x.kind === 'archive')
      return f ? { type: 'move', folderId: f.id } : undefined
    }
  }
}

export interface ApplyNewMailResult {
  applied: Array<{ ruleId: string; actionId: string; messageIds: string[] }>
  /** Matched but refused by the gate, so left in place. */
  blocked: RuleMatches['blocked']
  /** Matches that need the user (the rule's batch was bigger than one message), as previews. */
  pending: PendingChange[]
  modelCalls: number
}

/**
 * New mail meets the active rules. Each rule's matches run through the same organising path as a model's tool call, so the
 * policy gate, the per-turn ceiling and the action log all apply: one message is filed at once and logged (and recorded as
 * filed by the rule, for the correction path); several become a preview. Nothing for a proposed or paused rule.
 */
export async function applyRulesToNewMail(messages: readonly Message[], d: RuleMatchDeps & { organise: OrganiseDeps }): Promise<ApplyNewMailResult> {
  const { byRule, modelCalls, blocked } = await matchActiveRules(messages, d)
  const result: ApplyNewMailResult = { applied: [], pending: [], blocked, modelCalls }
  for (const [ruleId, msgs] of byRule) {
    const rule = d.store.get(ruleId)!
    const ids = msgs.map((m) => m.id)
    d.organise.session.newTurn()
    const args: Record<string, unknown> = { messageIds: ids, ...(rule.action.type === 'move' || rule.action.type === 'label' ? { folder: rule.action.target } : {}) }
    const r = await runMailOrganiseTool(TOOL_OF[rule.action.type], args, d.organise)
    if (r.status === 'applied' && r.actionId) {
      result.applied.push({ ruleId, actionId: r.actionId, messageIds: ids })
      for (const id of ids) {
        const now = await d.organise.action.cache.getMessage(id)
        d.store.recordFiling({ messageId: id, ruleId, actionId: r.actionId, folderIds: now?.folderIds ?? [] })
      }
    } else if (r.pending) result.pending.push(r.pending)
  }
  return result
}

/**
 * A rule that applies to mail already in the mailbox: the preview the user confirms (`confirmPending`), never a direct run.
 * Returns the pending change, or undefined when nothing would change.
 */
export async function previewRuleOnExisting(ruleId: string, existing: readonly Message[], d: RuleMatchDeps & { organise: OrganiseDeps }): Promise<PendingChange | undefined> {
  const rule = d.store.get(ruleId)
  if (!rule || rule.state !== 'active') return undefined
  const only = new RuleStore()
  only.put(rule)
  const { byRule } = await matchActiveRules(existing, { ...d, store: only })
  const ids = (byRule.get(ruleId) ?? []).map((m) => m.id)
  if (ids.length === 0) return undefined
  const change = await changeFor(d.organise.action, d.account, rule.action)
  if (!change) return undefined
  const preview = await previewChange(d.organise.action, change, ids)
  if (preview.rows.length === 0) return undefined
  return d.organise.session.add({ tool: TOOL_OF[rule.action.type], change, messageIds: preview.rows.map((r) => r.messageId), preview, reason: 'bulk' })
}

/**
 * After filing: check every message a rule filed against the gate again. Mail that no longer passes (a reply arrived, the user wrote back,
 * the review changed its mind) is a leak: the filing is undone when it still can be (the message goes back where it was), the leak is
 * recorded, and the rule is paused at the first one. Returns what it found so the surface can tell the user in the inbox.
 */
export async function rescanFiled(store: RuleStore, gate: RuleGate, ctx: ActionContext, now: () => string = () => new Date().toISOString()): Promise<RescanFinding[]> {
  const out: RescanFinding[] = []
  for (const rule of store.list()) {
    for (const filing of store.filingsOf(rule.id)) {
      const m = await ctx.cache.getMessage(filing.messageId)
      if (!m) continue
      const v = await gate.check(m)
      if (v.eligible) continue
      let undone = false
      try { const r = await undoAction(ctx, filing.actionId); undone = r.conflicts.length === 0 } catch { undone = false }
      store.clearFiling(filing.messageId)
      store.addLeak({ ruleId: rule.id, messageId: filing.messageId, reason: v.reason, at: now() })
      let paused = false
      if (rule.state === 'active') { pauseRule(store, rule.id); paused = true }
      out.push({ ruleId: rule.id, messageId: filing.messageId, reason: v.reason, undone, paused })
    }
  }
  return out
}

