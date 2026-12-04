// The admission gate is the shared `proposal_lifecycle` part in @buildaharness/runtime (packages/runtime/src/parts/proposal-admission.ts); this file keeps the old import path.
export { DEFAULT_GATE_CONFIG, quantise, confidenceTerm, admit } from '@buildaharness/runtime'
export type { ArmVersions, ArmResults, ArmRecord, PartitionInput, GateConfig, GateInput, GateReasonCode, PartitionSummary, GateResult } from '@buildaharness/runtime'
export type { AdmissionReason as GateReason } from '@buildaharness/runtime'
