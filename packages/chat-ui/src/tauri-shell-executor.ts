import { invoke } from '@tauri-apps/api/core'
import type { ShellCommandExecutor } from '@buildaharness/aielia'

interface ShellCommandOutcome {
  output: string
  exit_code: number | null
  timed_out: boolean
}

/**
 * ShellCommandExecutor backed by the desktop shell's `run_shell_command` Tauri command
 * (see src-tauri/src/lib.rs) instead of node:child_process, which can't run inside a webview.
 * Wired into PersonalAssistant's `shellTools.executeCommand` (App.tsx) — the same generic
 * resolvePendingAction path the CLI's shell-executor.ts backs, just over an invoke() instead
 * of a direct spawn. `cwd` is the staged path from the pending-action record. The host runs the command only if shell
 * commands are allowed, `cwd` is inside the workspace, and the user accepts its system dialog; otherwise the call
 * rejects with the reason and the staged action stays pending.
 */
export const tauriExecuteShellCommand: ShellCommandExecutor = async (command, cwd, options = {}) => {
  let outcome: ShellCommandOutcome
  try {
    outcome = await invoke<ShellCommandOutcome>('run_shell_command', {
      command,
      cwd,
      timeoutMs: options.timeoutMs ?? null,
    })
  } catch (err) {
    // invoke() rejects with a bare string, which the error display would drop.
    throw typeof err === 'string' ? new Error(err) : err
  }
  return { output: outcome.output, exitCode: outcome.exit_code, timedOut: outcome.timed_out }
}
