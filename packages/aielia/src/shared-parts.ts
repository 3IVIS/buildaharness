import { askModel, type OnUnusable, type TextModel } from '@buildaharness/runtime'

/**
 * The shared parts that Write and Email both use and that cannot call a model by themselves. Email imports them from here
 * (it belongs to neither app):
 * its modules may import no LLM client (the F8 source scan), so nothing that takes or builds a client goes in this file.
 */
export { parseModelJson, wrapUntrusted, defangUntrustedTags, buildModelInput, callTypeByOpening } from '@buildaharness/runtime'
export type { CallType, SettingsStore, TextModel } from '@buildaharness/runtime'

/** `askModel` over a text function only, so this door gives no way to hand it a client. */
export function askText<T, F = T>(question: { ask: TextModel; system: string; input: string | object; read: (parsed: unknown) => T | undefined; onUnusable: OnUnusable<F> }): Promise<T | F> {
  return askModel<T, F>(question)
}
// Approval, change-and-undo and job-with-progress. None of them takes a model client.
export { createApprovals, memoryStore, NotAppliedError } from '@buildaharness/runtime'
export type { ActionKind, Pending, PendingStore } from '@buildaharness/runtime'
export { createChangeLog, adapterLogStore, InMemoryAdapter } from '@buildaharness/runtime'
export type { Subject, ChangeEntry, LogRecord } from '@buildaharness/runtime'
export { createJobRunner, TurnAbortedError, createActivityLog } from '@buildaharness/runtime'
// The app-to-screen interface. It takes actions, approvals and a job runner, never a client.
export { createAppSession, resultOf } from '@buildaharness/runtime'
export type { ActionSpec, AppActionContext, AppEvent, AppSession, Decision, StopSupport } from '@buildaharness/runtime'
