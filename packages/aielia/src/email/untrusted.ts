// The logic lives in @buildaharness/runtime/mail (through ../mail-contract.ts); this file keeps the old import path.
export {
  MAIL_UNTRUSTED_PROMPT,
  MAIL_OVERSIZED_CHARS,
  findLinkMismatches,
  structuralMailFlags,
  assessMail,
} from '../mail-contract.js'
export type {
  MailFlagKind,
  MailFlag,
  MailInjectionJudge,
} from '../mail-contract.js'
