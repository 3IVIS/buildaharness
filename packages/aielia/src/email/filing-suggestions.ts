// Moved to @buildaharness/runtime/mail (mail_conversation, mail_filing, mail_chat, mail_context, mail_search); this file keeps the old import path.
import { FILING_SYSTEM_PROMPT as shared_FILING_SYSTEM_PROMPT } from '../mail-contract.js'
export const FILING_SYSTEM_PROMPT = shared_FILING_SYSTEM_PROMPT
export {
  informativeVerdict,
  folderHints,
  parseFilingAnswer,
  suggestFiling,
  filingSummary,
  filingUnreviewedNote,
} from '../mail-contract.js'
export type {
  FilingModel,
  NotInformative,
  FilingRow,
  FilingGroup,
  FilingView,
  FilingDeps,
} from '../mail-contract.js'
