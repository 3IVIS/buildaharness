import { invoke } from '@tauri-apps/api/core'
import type { ShellExecutionResult, StagedActionHost } from '@buildaharness/runtime'
import { declinedError } from './declined'

/**
 * The desktop executor contract of the shared approve flow: the Rust side keeps each staged action (src-tauri/src/actions.rs)
 * and carries it out by id, after showing the user in a system dialog what it will do. The page cannot write the workspace or
 * run a command any other way.
 */
interface ShellCommandOutcome {
  output: string
  exit_code: number | null
  timed_out: boolean
  duration_ms: number
}

/** invoke() rejects with a bare string, which the error display would drop. */
const asError = (err: unknown): never => {
  throw typeof err === 'string' ? (declinedError(err, true) ?? new Error(err)) : err
}

export function createTauriActionHost(options: { shellTimeoutMs?: number } = {}): StagedActionHost {
  return {
    stage: (action) => invoke<string>('stage_action', { action }).catch(asError),
    async execute(id): Promise<ShellExecutionResult | undefined> {
      const outcome = await invoke<ShellCommandOutcome | null>('execute_action', { id, timeoutMs: options.shellTimeoutMs ?? null }).catch(asError)
      return outcome ? { output: outcome.output, exitCode: outcome.exit_code, timedOut: outcome.timed_out, durationMs: outcome.duration_ms } : undefined
    },
    discard: (id) => invoke<void>('discard_action', { id }).catch(asError),
  }
}
