/**
 * Opt-in, append-only activity log for the terminal CLI: one JSON object per line in
 * `<dataDir>/activity-log.jsonl`, fed by the assistant's existing `onDebugLog` hook (user messages,
 * assistant replies, every tool call with its arguments and result, approval requests and decisions).
 *
 * Why: the per-message transcript (transcripts/transcript-msg_*.json) deliberately holds only plain
 * user/assistant text, so after a session there was no durable record of which tools ran, what they
 * returned, or what the user approved. Plain content is written (not scrubbed), so it is OFF unless
 * ASSISTANT_ACTIVITY_LOG is set to 1/true/on/yes, the same trade-off DebugLogEntry documents.
 * Node-only (fs): imported by cli.ts, never by the browser build.
 */
import { appendFileSync, chmodSync, mkdirSync } from 'node:fs'
import { createJsonlLogger, type JsonlLogFiles } from '@buildaharness/runtime'
import type { DebugLogEntry } from './debug-log.js'

export function activityLogEnabled(env: NodeJS.ProcessEnv): boolean {
  return /^(1|true|on|yes|enabled)$/i.test(env.ASSISTANT_ACTIVITY_LOG ?? '')
}

// The line format, the owner-only rule and the never-throws rule are the shared `jsonl_log` part; the node file calls are the platform plumbing.
const nodeFiles: JsonlLogFiles = {
  makePrivateFolder: (path) => { mkdirSync(path, { recursive: true, mode: 0o700 }) },
  // `mode` only applies when the file is created.
  append: (path, text) => appendFileSync(path, text, { mode: 0o600 }),
  restrict: (path) => chmodSync(path, 0o600),
}

/** Returns an `onDebugLog` callback appending `{at, sessionId, kind, content}` lines to `filePath`. Never throws. */
export function createActivityLogger(filePath: string, now: () => Date = () => new Date()): (entry: DebugLogEntry) => void {
  // A logging problem must never break a turn.
  return createJsonlLogger(nodeFiles, filePath, { now, onError: (err) => console.error('[activity-log] could not write an entry:', err) })
}
