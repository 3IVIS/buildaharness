import { MailWorkbench, type WorkbenchOptions as MailWorkbenchOptions, type WorkbenchToolDeps } from '../mail-contract.js'
import { MAIL_READ_TOOLS, isMailReadTool, runMailReadTool } from './mail-tools.js'
import { draftReply, type EmailReplyDraft } from './draft.js'
import { MAIL_ASK_SYSTEM_PROMPT as shared_MAIL_ASK_SYSTEM_PROMPT } from '../mail-contract.js'
/** The prompt text is the one in the mail contract; declared here so the spend-type scan sees it. */
export const MAIL_ASK_SYSTEM_PROMPT = shared_MAIL_ASK_SYSTEM_PROMPT

/**
 * The Email capabilities as one object a screen can drive (plans/aielia_email_capabilities_plan.html). The workbench is the shared part
 * `mail_workbench` (runtime/mail/mail-workbench.ts, through ../mail-contract.ts); this file keeps the old import path and binds the
 * app's own ports: the read-only tool runner (this app's tool definitions and policy gate) and the reply drafter (the writer's article model
 * and claim check, fed the model client the claim check calls). Same names, same behaviour as before. No `node:*` and no DOM imports.
 */

export type {
  ModelFn, WorkbenchEvent, SpamRow, RuleProposal, SavedRule, CatchUpView, SenderRow, SenderGroup, SendersView, SpamView, AskResult, FilingMoveReport, FilingUndoReport,
} from '../mail-contract.js'

export interface WorkbenchOptions extends Omit<MailWorkbenchOptions<EmailReplyDraft>, 'ports'> {
  /** The model client the claim check calls (the same capped one as `model`). Without it a draft that needs the check says it was not checked. */
  claimsClient?: Parameters<typeof draftReply>[0]['claimsClient']
  claimsModel?: string
}

export class EmailWorkbench extends MailWorkbench<EmailReplyDraft> {
  constructor(o: WorkbenchOptions) {
    const { claimsClient, claimsModel, ...rest } = o
    super({
      ...rest,
      ports: {
        readTools: {
          definitions: MAIL_READ_TOOLS,
          isTool: isMailReadTool,
          run: (name: string, args: Record<string, unknown>, deps: WorkbenchToolDeps) => runMailReadTool(name, args, deps),
        },
        draft: (input) => draftReply({
          ...input,
          ...(claimsClient ? { claimsClient } : {}), ...(claimsModel ? { claimsModel } : {}),
        }),
      },
    })
  }
}
