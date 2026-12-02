// The control plane moved to the shared runtime (parts.tool_control_plane); this file keeps Aielia's two environment readers.
export {
  createTurnControlPlaneState,
  moreRestrictiveControlState,
  recordToolOutcome,
  toolAvailabilityManifest,
  type ToolOutcome,
  type TurnControlPlaneState,
} from '@buildaharness/runtime'

/**
 * `AUDIT_CONTROL_STATE_TOOL_POLICY` gate — feature-value audit, EVAL-ONLY: default **ON** (unset /
 * empty / truthy keeps today's behaviour). Only the benchmark's `controlStateToolPolicyOff` and
 * `controlStateOff` arms set a falsy value (`0` / `false` / `off` / `no` / `disabled`), which pins the
 * ControlState that `evaluateToolPolicy` reads at ALLOW/NORMAL. Read at exactly one call site
 * (`createControlPlaneState`); the harness's own gate is a separate switch (`AUDIT_CONTROL_STATE_GATE`).
 */
export function controlStateToolPolicyEnabled(env?: Record<string, string | undefined>): boolean {
  const source = env ?? (typeof process !== 'undefined' ? process.env : {})
  const raw = String(source.AUDIT_CONTROL_STATE_TOOL_POLICY ?? '').trim().toLowerCase()
  if (raw === '') return true
  return !['0', 'false', 'off', 'no', 'disabled'].includes(raw)
}

/**
 * `AUDIT_CONTROL_STATE_GATE` gate — feature-value audit, EVAL-ONLY: default **ON**. Only the
 * `controlStateOff` arm sets a falsy value, which makes `HarnessBridge.run` pass
 * `skipControlState: true` to HarnessRuntime so `resolveAndStamp` leaves the harness's own state at
 * ALLOW/NORMAL (no gate BLOCK/ESCALATE, no reviewer-verdict CAUTIOUS). Read at one call site.
 */
export function controlStateGateEnabled(env?: Record<string, string | undefined>): boolean {
  const source = env ?? (typeof process !== 'undefined' ? process.env : {})
  const raw = String(source.AUDIT_CONTROL_STATE_GATE ?? '').trim().toLowerCase()
  if (raw === '') return true
  return !['0', 'false', 'off', 'no', 'disabled'].includes(raw)
}
