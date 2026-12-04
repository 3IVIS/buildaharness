/**
 * Pure logic backing PersonalAssistant's ASSISTANT_ASK_MODE handling — split out so it's
 * unit-testable in isolation, mirroring one-loop-flag.ts's exact shape (module-level default,
 * an injectable resolver so tests never touch real process.env).
 *
 * Q2 of the internal plan: the "global flag" control point (tier 1 of
 * Q1's three-tier INV-29 resolution) for the batched-questions ask-question mechanism, resolved
 * at this package's boundary and handed to `@buildaharness/harness`'s `resolveAskMode()` as
 * `globalEnabled`. 'disabled' (the default, for the whole rollout window, per Q1's
 * `DEFAULT_ASK_MODE`) means every escalation stays on today's plain `escalated`/`reply: null`
 * path — AskClarificationService is never reached. 'enabled' lets a populated
 * `EscalationHalt.blocker.questions` promote to `needs_clarification` instead.
 */
import { modeReaders } from '@buildaharness/runtime'
import { MODE_FEATURES } from './mode-switch-table.js'

export type AskMode = 'enabled' | 'disabled'

const READERS = modeReaders<AskMode>(MODE_FEATURES.askMode)

export const DEFAULT_ASK_MODE: AskMode = READERS.default

/**
 * Value-level resolver, shared by every surface: `resolveAskMode` (CLI, reads
 * `process.env.ASSISTANT_ASK_MODE`) and chat-ui's `envOverridesFromImportMetaEnv` (browser
 * build, reads Vite's `import.meta.env.VITE_ASSISTANT_ASK_MODE`). An unset or empty value falls
 * back to the default silently; an unrecognized non-empty value falls back with a startup
 * warning naming `varName` — same typo-tolerance-with-a-warning convention
 * `normalizeOneLoopMode` uses, since a silently-misread flag here is safety-relevant.
 */
export const normalizeAskMode = READERS.normalize

export const resolveAskMode = READERS.resolve
