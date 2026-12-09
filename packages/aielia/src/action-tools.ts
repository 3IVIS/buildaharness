/**
 * "Effect" tools — actions that change the world outside the workspace and must always be
 * approval-gated (adoption plan F2, path (a)). Today: `send_email`. Modelled on shell-tools.ts:
 * the executor here only ever *stages* a pending action (file-tools.ts's stagePendingAction), never
 * performs it. Delivery happens in applyPendingAction, after a human approves, via the injected
 * `SendEmail` transport (email.ts / email-smtp.ts).
 *
 * Browser-safe (no static Node imports) — reachable from assistant.ts/index.ts.
 */
import type { FsBackend, ToolDefinition } from '@buildaharness/runtime'
import { executeEmailTool } from '@buildaharness/runtime'
import { stagePendingAction } from './file-tools.js'
import { declaredToolDefinition } from './tool-declarations.js'
import { checkOutgoingText } from './outgoing-text-check.js'
import { isLikelyEmailAddress, type SendEmail } from './email.js'

export const SEND_EMAIL_TOOL: ToolDefinition = declaredToolDefinition('send_email')

export const ACTION_TOOLS: ToolDefinition[] = [SEND_EMAIL_TOOL]

/** Everything executeActionTool needs to validate + stage a proposal — no delivery capability required. */
export interface ActionStagingContext {
  backend: FsBackend
  workspaceRoot: string
}

/**
 * Everything PersonalAssistant needs to both stage and, once approved, actually deliver an effect
 * action. `sendEmail` is the injected transport (email.ts's createResendSender / email-smtp.ts's
 * createSmtpSender) — required, not optional, for the same reason ShellToolsContext.executeCommand
 * is: assistant.ts/index.ts is bundled into the browser build and must never import a transport
 * directly, so a Node caller (cli.ts) wires the real one in.
 */
export interface ActionToolsContext extends ActionStagingContext {
  sendEmail: SendEmail
}

export type { EmailToolResult as ActionToolResult } from '@buildaharness/runtime'

export class InvalidEmailArgsError extends Error {
  constructor(detail: string) {
    super(detail)
    this.name = 'InvalidEmailArgsError'
  }
}

/**
 * Executes send_email by name (the shared `executeEmailTool`, parts.chat_action_tools). Never delivers anything itself: it only stages,
 * exactly like write_file and run_shell_command. The argument checks run on the call's own concrete arguments, whatever the risk
 * classifier concluded about the phrasing (see stagePendingAction in file-tools.ts).
 */
export function executeActionTool(ctx: ActionStagingContext, toolName: string, input: Record<string, unknown>) {
  return executeEmailTool(ctx, stagePendingAction, { invalid: (m) => new InvalidEmailArgsError(m), isAddress: isLikelyEmailAddress, outgoingProblem: checkOutgoingText }, toolName, input)
}
