// Stopping a turn or a job is the runtime's (stop.ts); PersonalAssistant.turn() turns TurnAbortedError into a `cancelled` result.
export { TurnAbortedError, gateLlmClient, raceAbort, stoppableLlmClient } from '@buildaharness/runtime'
export type { AbortGate } from '@buildaharness/runtime'
