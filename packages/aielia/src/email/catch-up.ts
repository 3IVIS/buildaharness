// The logic lives in @buildaharness/runtime/mail (through ../mail-contract.ts); this file keeps the old import path.
export {
  threadsToReview,
  estimateCatchUp,
  loadThread,
  runCatchUp,
  needsResponse,
  catchUpParts,
  catchUpSummary,
} from '../mail-contract.js'
export type {
  CatchUpDeps,
  CatchUpProgress,
  CatchUpEstimate,
  CatchUpItem,
  CatchUpResult,
} from '../mail-contract.js'
