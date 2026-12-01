import { resolveNonInteractiveMode, type NonInteractiveMode } from '@buildaharness/app-node'

/** `decline` or `require-tty`: see NonInteractiveMode in @buildaharness/app-node and README.md's "Non-interactive / scripted use". */
export type NonInteractiveApprovalMode = NonInteractiveMode

/** Reads ASSISTANT_NON_INTERACTIVE_APPROVAL; an unrecognised value warns and counts as unset. Unset leaves the ordinary prompts. */
export function resolveNonInteractiveApprovalMode(env: NodeJS.ProcessEnv): NonInteractiveApprovalMode | undefined {
  return resolveNonInteractiveMode(env, 'ASSISTANT_NON_INTERACTIVE_APPROVAL')
}
