// `/email <subcommand>`: parsing and wording live in @buildaharness/runtime/mail (mail-command.ts, through ../mail-contract.ts); this file keeps the old import path.
export { EMAIL_SUBCOMMANDS, emailUsageLines, parseEmailCommand, formatEmailCommand } from '../mail-contract.js'
export type { EmailSubcommand, EmailCommand } from '../mail-contract.js'
