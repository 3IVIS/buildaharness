// The organising tools are the shared part `mail_organise` (runtime/mail/mail-organise-tools.ts); this file keeps the old import
// path and binds the app's own tool policy (tool-policy.ts) as the part's required policy port. The call keeps its three arguments.
import { runMailOrganiseTool as runSharedOrganiseTool, type OrganiseDeps as SharedOrganiseDeps, type OrganiseResult } from '../mail-contract.js'
import type { ActionContext } from './action-log.js'
import { evaluateToolPolicy, mailToolClass } from '../tool-policy.js'

export {
  MAIL_ORGANISE_TOOL_NAMES,
  MAIL_ORGANISE_TOOLS,
  isMailOrganiseTool,
  SnoozeStore,
  OrganiseSession,
  confirmPending,
  rejectPending,
  wakeDueSnoozes,
  runEmailUndo,
} from '../mail-contract.js'
export type {
  MailOrganiseToolName,
  SnoozeRecord,
  PendingChange,
  OrganiseStatus,
  OrganiseResult,
} from '../mail-contract.js'

/** The part's deps, with the app's own action context (its cache has more than the part needs). */
export interface OrganiseDeps extends Omit<SharedOrganiseDeps, 'action'> { action: ActionContext }

/** Run one organising tool behind the app's tool policy (deterministic, decided before anything runs). */
export function runMailOrganiseTool(name: string, args: Record<string, unknown>, d: OrganiseDeps): Promise<OrganiseResult> {
  return runSharedOrganiseTool(name, args, d, { evaluate: evaluateToolPolicy, classOf: mailToolClass })
}
