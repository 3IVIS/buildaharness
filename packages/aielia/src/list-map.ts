// The runtime's list map and its progress shape, passed on for modules that may not import the runtime package itself (email/ is
// kept free of it so that it cannot reach a model client; see email/privacy.test.ts). Never add a client here.
export { mapList, mapLimit } from '@buildaharness/runtime'
export type { CountProgress } from '@buildaharness/runtime'
// Batch judgement: it takes a text-in, text-out function, never a client.
export { judgeBatch, estimateBatch, readBatchEntries, memoryRecordStore } from '@buildaharness/runtime'
export type { JudgeSpec, JudgeResult, RecordStore } from '@buildaharness/runtime'
