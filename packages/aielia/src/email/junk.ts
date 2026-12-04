// The logic lives in @buildaharness/runtime/mail (through ../mail-contract.ts); this file keeps the old import path. The move proposal moved with them (it works over the shared action log and organising session).
import { JUNK_SYSTEM_PROMPT as shared_JUNK_SYSTEM_PROMPT } from '../mail-contract.js'
/** The prompt text is the one in the mail contract; declared here so the spend-type scan sees it. */
export const JUNK_SYSTEM_PROMPT = shared_JUNK_SYSTEM_PROMPT

export {
  JunkVerdictSchema,
  InMemoryJunkStore,
  overrideJunk,
  learnJunkSignals,
  exactJunkVerdict,
  parseJunkAnswer,
  newestInboundSender,
  classifyJunk,
  proposeJunkMoves,
} from '../mail-contract.js'
export type {
  JunkVerdict,
  JunkStore,
  JunkSignals,
  LearnJunkOptions,
  JunkModel,
  ClassifyJunkOptions,
  ClassifyJunkResult,
  JunkProposal,
} from '../mail-contract.js'
