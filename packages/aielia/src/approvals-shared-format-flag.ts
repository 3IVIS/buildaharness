/**
 * The feature `approvals-shared-format` (plans/approvals_migration_plan.md, R3). OFF by default. When ON, Chat's pending-action
 * staging and undo-log writing, and the claude-cli MCP server's staging, write format version 2 records through the shared
 * parts (a superset of version 1, see `chatPendingCodec`). OFF writes exactly the bytes it always did. Readers accept both
 * either way. It is an operator switch: only the variable pins it, no config key and no settings row.
 *
 * The MCP server is a separate process, so the parent passes the choice in `ASSISTANT_APPROVAL_FORMAT_V2` (see
 * `claude-cli-llm-client.ts`); the server reads that (or, standalone, the pinning variable) with `featureOn`.
 */
import { resolveFeatures, type FeatureDef } from '@buildaharness/runtime'

export const APPROVALS_SHARED_FORMAT_ENV = 'ASSISTANT_SHARED_APPROVAL_FORMAT'
/** The variable the parent hands to the MCP server process, only when the feature is on. */
export const APPROVALS_SHARED_FORMAT_CHILD_ENV = 'ASSISTANT_APPROVAL_FORMAT_V2'

export const APPROVALS_SHARED_FORMAT_FEATURE: FeatureDef = {
  id: 'approvals-shared-format',
  kind: 'switch',
  default: false,
  who: 'operator',
  env: APPROVALS_SHARED_FORMAT_ENV,
  description: 'Write pending actions and the undo log in format version 2 through the shared approval parts',
}

type Env = Readonly<Record<string, string | undefined>>

const processEnv = (): Env => (typeof process !== 'undefined' && process.env ? process.env : {})

export function sharedApprovalFormatEnabled(env: Env = processEnv()): boolean {
  return resolveFeatures([APPROVALS_SHARED_FORMAT_FEATURE], {}, env)[0]?.value === true
}
