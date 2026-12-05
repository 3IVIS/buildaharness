// The logic lives in @buildaharness/runtime/mail (through ../mail-contract.ts); this file keeps the old import path.
import { SENDER_SYSTEM_PROMPT as shared_SENDER_SYSTEM_PROMPT } from '../mail-contract.js'
/** The prompt text is the one in the mail contract; declared here so the spend-type scan sees it. */
export const SENDER_SYSTEM_PROMPT = shared_SENDER_SYSTEM_PROMPT
export {
  SENDER_KINDS,
  SenderKindSchema,
  SENDER_KIND_LABEL,
  SPAM_KINDS,
  SenderRecordSchema,
  InMemorySenderStore,
  buildSenderProfiles,
  parseSenderAnswer,
  classifySenders,
  setSenderKind,
} from '../mail-contract.js'
export type {
  SenderKind,
  SenderProfile,
  SenderRecord,
  SenderStore,
  SenderModel,
  ClassifySendersOptions,
  ClassifySendersResult,
} from '../mail-contract.js'
