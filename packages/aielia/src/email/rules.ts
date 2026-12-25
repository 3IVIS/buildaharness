// The matching, learning and lifecycle of filing rules live in @buildaharness/runtime/mail (through ../mail-contract.ts); this file keeps the old import path. Applying a rule to mail runs through this app's organising path (policy gate, per-turn ceiling, action log) and undoes through its action log, so those three functions stay here.
import { RULE_PROPOSE_SYSTEM_PROMPT as shared_RULE_PROPOSE_SYSTEM_PROMPT, RULE_JUDGE_SYSTEM_PROMPT as shared_RULE_JUDGE_SYSTEM_PROMPT } from '../mail-contract.js'
/** The prompt text is the one in the mail contract; declared here so the spend-type scan sees it. */
export const RULE_PROPOSE_SYSTEM_PROMPT = shared_RULE_PROPOSE_SYSTEM_PROMPT
/** The prompt text is the one in the mail contract; declared here so the spend-type scan sees it. */
export const RULE_JUDGE_SYSTEM_PROMPT = shared_RULE_JUDGE_SYSTEM_PROMPT
import { applyRulesToNewMailWith, previewRuleOnExistingWith, type ApplyNewMailResult, type RuleMatchDeps } from '../mail-contract.js'
import type { Message } from '../mail-contract.js'
import { runMailOrganiseTool, type OrganiseDeps, type PendingChange } from './organise-tools.js'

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
  rescanFiled,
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

export type { ApplyNewMailResult } from '../mail-contract.js'

/** New mail meets the active rules, through this app's organising path (its tool policy is the part's policy port). */
export function applyRulesToNewMail(messages: readonly Message[], d: RuleMatchDeps & { organise: OrganiseDeps }): Promise<ApplyNewMailResult> {
  return applyRulesToNewMailWith(messages, d, runMailOrganiseTool)
}

/** A rule on mail already in the mailbox: the preview the person confirms. */
export function previewRuleOnExisting(ruleId: string, existing: readonly Message[], d: RuleMatchDeps & { organise: OrganiseDeps }): Promise<PendingChange | undefined> {
  return previewRuleOnExistingWith(ruleId, existing, d)
}
