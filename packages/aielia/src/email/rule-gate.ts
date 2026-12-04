// The eligibility gate for filing rules lives in @buildaharness/runtime/mail (mail_rules, mail-rule-gate.ts); this file keeps the old import path.
export { NO_ACTION_CATEGORIES, GATE_REASON_TEXT, threadEligibility, correspondentsOf, createRuleGate, eligibleMessageIds } from '../mail-contract.js'
export type { GateRecords, GateReason, GateVerdict, RuleGate } from '../mail-contract.js'
