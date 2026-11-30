// Hedging of the small structured side calls. It lives in the runtime, as a service every node uses.
export { withSideCallPolicy, isTransientFailure, SIDE_CALL_HEDGE_AFTER_MS, SIDE_CALL_TIMEOUT_MS, type SideCallPolicyOptions } from '@buildaharness/runtime'
