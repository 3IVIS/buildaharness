import { OfflineMailSession, sampleTriageModel, sampleDraftModel, sampleJunkModel, type OfflineEmailSessionOptions, type OfflineSessionPorts } from '../mail-testkit-contract.js'
import { runMailReadTool } from './mail-tools.js'
import { runMailOrganiseTool } from './organise-tools.js'
import { SendCoordinator } from './send.js'
import { draftReply, type EmailReplyDraft } from './draft.js'
import { parseEmailCommand, formatEmailCommand, type EmailCommand } from '../mail-contract.js'

/**
 * `/email` over the fake provider and the invented sample mailbox, with no network and no model. The session is the shared part
 * `mail_offline_session` (runtime/mail/testkit/offline-session.ts); this file keeps the old import path and binds the app's own pieces
 * (its reply drafter with the writer's article model, its tool policy for the read-only tools and the organising call, its send coordinator
 * with the app's approval wording) and the `/email` line parser, which is the app's command table. No `node:*` and no DOM imports.
 */

export { sampleTriageModel, sampleDraftModel, sampleJunkModel }
export type { OfflineEmailSessionOptions, OfflineCatchUp, OfflineReview, OfflineSpam, OfflineReply } from '../mail-testkit-contract.js'

const PORTS: OfflineSessionPorts<EmailReplyDraft> = {
  draft: (input) => draftReply(input),
  runReadTool: (name, args, deps) => runMailReadTool(name, args, deps),
  runOrganise: runMailOrganiseTool,
  createSender: (provider) => new SendCoordinator(provider),
}

export class OfflineEmailSession extends OfflineMailSession<EmailReplyDraft> {
  constructor(opts: OfflineEmailSessionOptions = {}) { super(PORTS, opts) }

  /**
   * `run`, for a surface that can ask a yes/no question: a staged reply is shown to `ask` and goes out only when it answers true,
   * bound to the fingerprint of exactly what was shown (never part of the wording). "Out" means the sample mailbox's own Sent folder.
   */
  async runWithApproval(args: readonly string[], ask: (proposal: string[]) => Promise<boolean>): Promise<string[]> {
    const cmd: EmailCommand = parseEmailCommand(args)
    if (cmd.kind !== 'run' || cmd.sub !== 'reply') return this.run(args)
    const head = formatEmailCommand(cmd, true)
    const { staged, lines } = await this.reply(cmd.args[0])
    if (!staged) return [...head, ...lines]
    if (!(await ask([...head, ...lines]))) return ['Not sent. The draft stays in the sample mailbox\'s Drafts.']
    try {
      await this.approve(staged.id, staged.fingerprint)
    } catch (e) {
      return [`Not sent: ${e instanceof Error ? e.message : String(e)}`]
    }
    return ['Message sent to the sample mailbox only: nothing left this machine.']
  }

  /** Run one parsed `/email` line. Subcommands this offline session does not implement say so. */
  async run(args: readonly string[]): Promise<string[]> {
    const cmd: EmailCommand = parseEmailCommand(args)
    if (cmd.kind !== 'run') return formatEmailCommand(cmd, true)
    const head = formatEmailCommand(cmd, true)
    switch (cmd.sub) {
      case 'review': return [...head, ...(await this.review()).lines]
      case 'catchup': return [...head, ...(await this.catchUp(cmd.args[0])).lines]
      case 'spam': return [...head, ...(await this.spam(cmd.args[0] === 'move')).lines]
      case 'todo': return [...head, ...(await this.todo()).lines]
      case 'reply': return [...head, ...(await this.reply(cmd.args[0])).lines]
      default: return [...head, 'This part is not available in the sample mailbox.']
    }
  }
}
