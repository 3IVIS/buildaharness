import type { ShellCommandExecutor } from '@buildaharness/aielia'
import { createTauriActionHost } from './tauri-action-host'

/**
 * ShellCommandExecutor for the desktop app, which cannot start processes from the webview: the command is staged with the
 * Rust side and carried out by id (tauri-action-host.ts), so it runs only if shell commands are allowed, `cwd` is inside the
 * workspace, and the user accepts the system dialog. A refusal rejects with the reason and the staged action stays pending.
 */
export const tauriExecuteShellCommand: ShellCommandExecutor = async (command, cwd, options = {}) => {
  const host = createTauriActionHost({ shellTimeoutMs: options.timeoutMs })
  const outcome = await host.execute(await host.stage({ kind: 'shell', command, cwd }))
  return outcome!
}
