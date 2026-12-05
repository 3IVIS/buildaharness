import { excludeFromGit } from '@buildaharness/app-node'
import { AIELIA_IDENTITY } from './config-identity.js'

/** Directories Aielia keeps inside the workspace for its own state. */
export const AIELIA_STATE_DIRS = ['.pending-actions', '.undo-log', '.buildaharness'] as const

/** Keeps those directories out of the user's `git status` (see excludeFromGit). */
export function excludeAieliaStateFromGit(workspaceRoot: string): Promise<string[]> {
  return excludeFromGit(workspaceRoot, AIELIA_STATE_DIRS, { appName: AIELIA_IDENTITY.name })
}
