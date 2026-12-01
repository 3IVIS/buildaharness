import { evaluateToolGate, type ToolEffect, type ToolGateResult, type ToolManifest } from '@buildaharness/runtime'
import type { ToolEffectClass } from '@buildaharness/harness'
import type { RiskLevel } from './turn-intent-classifier.js'

/**
 * Phase 4 of the internal plan: the deterministic,
 * authoritative decision point for whether a specific tool call may proceed — replacing "advisory
 * LLM classification, checked after the fact" with "deterministic policy informed by real harness
 * state, checked before execution" (the substantive fix both external architecture critiques
 * asked for).
 *
 * The decision itself is the shared gate (`evaluateToolGate`, `@buildaharness/runtime`). This file holds what is
 * Aielia's: the tables of its tools, its reason wording, and the upper-case decisions its callers read.
 *
 * Modeled on file-tools.ts's stagePendingAction gate, which already runs unconditionally on a
 * tool call's own concrete arguments (the literal path/content or command/cwd), independent of
 * whatever risk-classifier text patterns concluded about the user's phrasing — see that function's
 * own doc comment for the "gate on the concrete tool call, not the free text" rationale this
 * module generalizes into a single, reusable, unit-testable decision function instead of the
 * pattern living only inline at each tool's own call site.
 *
 * `riskHint` (turn-intent-classifier.ts's RiskLevel, including the fail-safe 'UNKNOWN') is an
 * input/signal, never itself the gate — a HIGH riskHint can't downgrade a real harness DENY, and a
 * LOW riskHint can't upgrade past what the concrete tool call and control state already require.
 */
export type ToolPolicyDecision = 'ALLOW' | 'REQUIRE_APPROVAL' | 'DENY'

/** Structural subset of packages/harness's ControlState — only the fields this policy reads,
 * so callers can pass either a live ControlState instance or a plain matching object without an
 * import-time dependency on the class itself. */
export interface ToolPolicyControlState {
  permission: 'ALLOW' | 'DENY'
  execution_mode: 'NORMAL' | 'CAUTIOUS' | 'RECOVERY'
  escalation: 'NONE' | 'HUMAN_REQUIRED' | 'SYSTEM_BREAKING'
}

export interface ToolPolicyInput {
  toolName: string
  riskHint: RiskLevel
  /**
   * The harness's live ControlState for this turn, when one has actually been computed —
   * `undefined` for the pre-evidence baseline before any tool call this turn has produced
   * observations to resolve a real ControlState from (see resolve-control-state.ts: a fresh
   * WorldModel with zero evidence resolves to an uninformative NORMAL/ALLOW every time, so
   * treating "not yet computed" the same as "computed and permissive" costs nothing here).
   */
  controlState?: ToolPolicyControlState
  /** Set to 'untrusted_mail' when the turn has shown mail text to the model. */
  origin?: ToolCallOrigin
}

export interface ToolPolicyResult {
  decision: ToolPolicyDecision
  reason: string
  /** Where the proposing context came from, echoed so the approval UI can show it. */
  origin?: ToolCallOrigin
}

/** `untrusted_mail`: the call was proposed in a turn that read mail text. */
export type ToolCallOrigin = 'user' | 'untrusted_mail'

/** Mail tool risk classes (plan section 6). */
export type MailToolClass = 'read_only' | 'reversible' | 'creates_for_review' | 'outward_or_destructive'

export const MAIL_TOOL_CLASSES: Readonly<Record<string, MailToolClass>> = {
  mail_search: 'read_only',
  mail_read_thread: 'read_only',
  mail_list_folders: 'read_only',
  mail_summarise: 'read_only',
  mail_list_todo: 'read_only',
  mail_count: 'read_only',
  mail_catch_up: 'read_only',
  mail_move: 'reversible',
  mail_label: 'reversible',
  mail_archive: 'reversible',
  mail_mark_read: 'reversible',
  mail_flag: 'reversible',
  mail_snooze: 'reversible',
  mail_create_draft: 'creates_for_review',
  mail_propose_folder: 'creates_for_review',
  mail_propose_rule: 'creates_for_review',
  mail_send: 'outward_or_destructive',
  mail_delete_permanent: 'outward_or_destructive',
  mail_empty_trash: 'outward_or_destructive',
  mail_unsubscribe: 'outward_or_destructive',
  mail_create_auto_rule: 'outward_or_destructive',
}

/** Class of a mail tool, or undefined for a non-mail tool. An unlisted `mail_*` name is treated as outward (fail safe). */
export function mailToolClass(toolName: string): MailToolClass | undefined {
  if (Object.prototype.hasOwnProperty.call(MAIL_TOOL_CLASSES, toolName)) return MAIL_TOOL_CLASSES[toolName]
  return toolName.startsWith('mail_') ? 'outward_or_destructive' : undefined
}

/**
 * The chat tools. `effect` decides the gate; `effectClass` is the harness's view (AL5a: a non-linguistic source for
 * which tools a turn may use to change the world, see tool-effect-class.ts). `network` there is outbound read-only
 * egress. Keep in step with the tool definitions in file-tools.ts, web-tools.ts, shell-tools.ts, reminder-tools.ts,
 * recall-tool.ts and action-tools.ts. A tool missing here needs approval; tool-declarations.test.ts fails for one.
 */
export const CHAT_TOOL_MANIFEST: Readonly<Record<string, { effect: ToolEffect; effectClass: ToolEffectClass }>> = {
  read_file: { effect: 'read', effectClass: 'read' },
  list_directory: { effect: 'read', effectClass: 'read' },
  list_reminders: { effect: 'read', effectClass: 'read' },
  recall_memory: { effect: 'read', effectClass: 'read' },
  web_search: { effect: 'read', effectClass: 'network' },
  fetch_url: { effect: 'read', effectClass: 'network' },
  write_file: { effect: 'outward', effectClass: 'write' },
  // Writes only the user's own reminder list.
  create_reminder: { effect: 'local', effectClass: 'write' },
  send_email: { effect: 'outward', effectClass: 'write' },
  run_shell_command: { effect: 'outward', effectClass: 'execute' },
}

const MAIL_EFFECTS: Record<MailToolClass, ToolEffect> = {
  read_only: 'read',
  reversible: 'reversible',
  creates_for_review: 'review',
  outward_or_destructive: 'outward',
}

const TOOL_MANIFEST: ToolManifest = {
  ...CHAT_TOOL_MANIFEST,
  ...Object.fromEntries(Object.entries(MAIL_TOOL_CLASSES).map(([name, mailClass]) => [name, { effect: MAIL_EFFECTS[mailClass] }])),
}

/** Whether this policy knows the tool. An unknown one requires approval, so a new tool with an effect is never allowed by default. */
export function isDeclaredTool(toolName: string): boolean {
  return Object.prototype.hasOwnProperty.call(TOOL_MANIFEST, toolName)
}

const DECISIONS: Record<ToolGateResult['decision'], ToolPolicyDecision> = { allow: 'ALLOW', require_approval: 'REQUIRE_APPROVAL', deny: 'DENY' }

function reasonFor(rule: ToolGateResult['rule'], input: ToolPolicyInput): string {
  const { toolName, controlState, origin } = input
  switch (rule) {
    case 'outward':
      return mailToolClass(toolName)
        ? `${toolName} is outward or destructive mail action — always staged for approval of the concrete action, never auto-approved${origin === 'untrusted_mail' ? ' (proposed after reading untrusted mail)' : ''}`
        : `${toolName} is a consequential tool — always staged for approval, independent of risk classification or control state`
    case 'untrusted_origin':
      return `${toolName} was proposed after reading untrusted mail — staged for approval, origin shown`
    case 'control_deny':
      return 'harness control state denies action this turn'
    case 'escalation':
      return `harness escalation state (${controlState?.escalation}) requires human review before continuing`
    // A classifier failure (failSafeClassification) returns riskHint: 'UNKNOWN' — require approval rather than assume
    // safety, same fail-safe direction turn-intent-classifier.ts's own requiresApproval: true already takes.
    case 'unknown_risk':
      return 'risk classification failed (fail-safe UNKNOWN) — requiring approval rather than assuming safety'
    case 'unlisted':
      return `${toolName} is not a declared tool — requiring approval rather than assuming it only reads`
    case 'allowed':
      return controlState
        ? `harness control state permits (execution_mode=${controlState.execution_mode})`
        : 'no harness control state resolved yet this turn — allowed at the pre-evidence baseline'
  }
}

export function evaluateToolPolicy(input: ToolPolicyInput): ToolPolicyResult {
  const { toolName } = input
  // An unlisted `mail_*` name is gated as outward, though it stays undeclared.
  const manifest: ToolManifest =
    !isDeclaredTool(toolName) && mailToolClass(toolName) ? { [toolName]: { effect: MAIL_EFFECTS.outward_or_destructive } } : TOOL_MANIFEST
  const gate = evaluateToolGate({
    tool: toolName,
    manifest,
    risk: input.riskHint,
    controlState: input.controlState,
    origin: input.origin === 'untrusted_mail' ? 'untrusted' : input.origin,
  })
  const result: ToolPolicyResult = { decision: DECISIONS[gate.decision], reason: reasonFor(gate.rule, input) }
  return input.origin ? { ...result, origin: input.origin } : result
}
