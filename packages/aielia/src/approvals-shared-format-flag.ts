/**
 * The feature `approvals-shared-format` (plans/approvals_migration_plan.md, R3, default flipped by R4). ON by default. When ON,
 * Chat's pending-action staging and undo-log writing, and the claude-cli MCP server's staging, write format version 2 records
 * through the shared parts (a superset of version 1, see `chatPendingCodec`). OFF (`ASSISTANT_SHARED_APPROVAL_FORMAT=0`) writes
 * exactly the v1 bytes it always did. Readers accept both either way. It is an operator switch: only the variable pins it, no
 * config key and no settings row. A pin that is neither on nor off holds the switch OFF (v1, the format every version reads).
 *
 * The MCP server is a separate process, so the parent passes the choice in `ASSISTANT_APPROVAL_FORMAT_V2` (see
 * `claude-cli-llm-client.ts`); the server reads that (or, standalone, the pinning variable) with `featureOn`.
 */
import { compareVersions, resolveFeatures, type FeatureDef } from '@buildaharness/runtime'

export const APPROVALS_SHARED_FORMAT_ENV = 'ASSISTANT_SHARED_APPROVAL_FORMAT'
/** The variable the parent hands to the MCP server process: `0` when the feature is off (the server's own default is on, so nothing is passed when it is on; `1` is also read as on). */
export const APPROVALS_SHARED_FORMAT_CHILD_ENV = 'ASSISTANT_APPROVAL_FORMAT_V2'

export const APPROVALS_SHARED_FORMAT_FEATURE: FeatureDef = {
  id: 'approvals-shared-format',
  kind: 'switch',
  default: true,
  who: 'operator',
  env: APPROVALS_SHARED_FORMAT_ENV,
  description: 'Write pending actions and the undo log in format version 2 through the shared approval parts',
}

/**
 * The guard for R4 (plans/approvals_migration_plan.md, section 11): the first Aielia version whose readers decode format v2
 * records through the shared codecs. The release that ships the v2 default must carry a version at or above this one, and must
 * not list an older version as supported. (v2 is a superset of v1, so an older reader still finds every v1 key; this is the
 * floor for "reads v2 on purpose".) The update manifest carries it as `minimumVersion` (`scripts/generate-aielia-manifest.mjs`
 * reads this line), and the update notice says the update is required below it.
 */
export const APPROVAL_V2_MIN_READER_VERSION = '0.3.15'

/** True when `version` is one that reads format v2 on purpose (see `APPROVAL_V2_MIN_READER_VERSION`). */
export function readsApprovalV2(version: string): boolean {
  return compareVersions(version, APPROVAL_V2_MIN_READER_VERSION) >= 0
}

type Env = Readonly<Record<string, string | undefined>>

const processEnv = (): Env => (typeof process !== 'undefined' && process.env ? process.env : {})

export function sharedApprovalFormatEnabled(env: Env = processEnv()): boolean {
  return resolveFeatures([APPROVALS_SHARED_FORMAT_FEATURE], {}, env)[0]?.value === true
}
