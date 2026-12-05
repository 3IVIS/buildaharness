import { runShellCommand } from '@buildaharness/app-node'
import type { ShellCommandExecutor } from './shell-tools.js'

/**
 * The real subprocess implementation of ShellCommandExecutor, from the shared Node ports. Node only: not exported from
 * this package's index, because assistant.ts is bundled into the browser build; only a Node caller (cli.ts) wires it in
 * as PersonalAssistantOptions.shellTools.executeCommand.
 */
export const runApprovedShellCommand: ShellCommandExecutor = runShellCommand
