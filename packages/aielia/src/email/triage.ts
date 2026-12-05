// The logic lives in @buildaharness/runtime/mail (through ../mail-contract.ts); this file keeps the old import path.
import { TRIAGE_SYSTEM_PROMPT as shared_TRIAGE_SYSTEM_PROMPT } from '../mail-contract.js'
/** The prompt text is the one in the mail contract; declared here so the spend-type scan sees it. */
export const TRIAGE_SYSTEM_PROMPT = shared_TRIAGE_SYSTEM_PROMPT
export {
  InMemoryTriageStore,
  parseTriageAnswer,
  overrideTriage,
  triageRecords,
  triageThreads,
} from '../mail-contract.js'
export type {
  TriageModel,
  TriageStore,
  TriageThread,
  TriageOptions,
  TriageRunResult,
} from '../mail-contract.js'
