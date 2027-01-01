import { defaultModelForBackend, defineAssembly } from '@buildaharness/runtime'
import type { PersonalAssistantOptions } from './assistant.js'
import type { AssistantConfig } from './config.js'
import { isGoalGraphSuggestEnabled } from './goal-graph-suggest-flag.js'

/** Which of the config-derived options a surface passes at all. A surface that leaves one off gets PersonalAssistant's default for it. */
export interface AssistantFeatures {
  spendCap: boolean
  ambiguityGuard: boolean
  /** Passes `config.activeProject`, falling back to `platform.workspaceRoot`. */
  activeProject: boolean
  consolidateOnNewSession: boolean
  /** Where a reached spend limit is raised: a surface with a settings screen says so, the others name the command. */
  limitsInSettings: boolean
}

/** What only the surface can supply: its LLM client, storage, tools and logging, plus which optional features it enables. */
export interface AssistantPlatform {
  llmClient: NonNullable<PersonalAssistantOptions['llmClient']>
  memory?: PersonalAssistantOptions['memory']
  /** Where the new memory keeps its records (`memoryEngine: 'package'`): SQLite for the CLI, IndexedDB for the apps. */
  memoryStore?: () => PersonalAssistantOptions['memoryStore']
  experienceStore?: PersonalAssistantOptions['experienceStore']
  checkpointStore?: PersonalAssistantOptions['checkpointStore']
  /** Where the surface's processes share a store that the Web Locks of a page do not cover (the CLI: a file lock). */
  actionLock?: PersonalAssistantOptions['actionLock']
  reminderStore?: PersonalAssistantOptions['reminderStore']
  fileTools?: PersonalAssistantOptions['fileTools']
  shellTools?: PersonalAssistantOptions['shellTools']
  webTools?: PersonalAssistantOptions['webTools']
  actionTools?: PersonalAssistantOptions['actionTools']
  onDebugLog?: PersonalAssistantOptions['onDebugLog']
  /** Default project when `config.activeProject` is unset (only used when `features.activeProject`). */
  workspaceRoot?: string
  features: AssistantFeatures
}

/** What each surface enables. The parity test snapshots the keys each preset passes. */
export const CLI_FEATURES: AssistantFeatures = { spendCap: true, ambiguityGuard: true, activeProject: true, consolidateOnNewSession: true, limitsInSettings: false }
// D1/D2: the apps honour the spend cap, the ambiguity guard and /project, all inert until configured. Consolidation proposals on /new stay CLI-only (the apps have no /memory consolidate control).
export const DESKTOP_FEATURES: AssistantFeatures = { spendCap: true, ambiguityGuard: true, activeProject: true, consolidateOnNewSession: false, limitsInSettings: true }
export const WEB_FEATURES: AssistantFeatures = { spendCap: true, ambiguityGuard: true, activeProject: true, consolidateOnNewSession: false, limitsInSettings: true }

/**
 * The PersonalAssistant.create options derived from AssistantConfig, built once for every surface. Keys a
 * surface leaves unset are omitted rather than passed as undefined, so PersonalAssistant's defaults apply.
 * The assembly itself (base options, gates by feature preset, undefined omitted) is the shared `defineAssembly`; this is the app's table.
 */
export const buildAssistantOptions: (config: AssistantConfig, platform: AssistantPlatform) => PersonalAssistantOptions = defineAssembly<AssistantConfig, AssistantPlatform, PersonalAssistantOptions, keyof AssistantFeatures>({
  base: (config, platform) => ({
    llmClient: platform.llmClient,
    // Name the backend's real default when none is set, so spend tracking prices the model that actually runs (not the Anthropic default).
    model: config.model || defaultModelForBackend(config.llmBackend),
    memoryBudgetChars: config.memoryBudgetChars,
    memoryWriteMode: config.memoryWriteMode,
    // The new memory only when chosen: the store is not even opened otherwise.
    memoryStore: config.memoryEngine === 'package' ? platform.memoryStore?.() : undefined,
    dangerouslySkipPermissions: config.dangerouslySkipPermissions,
    // Undefined config means PersonalAssistant's own default for oneLoopMode, layerPolicyMode and planMode.
    oneLoopMode: config.oneLoopMode,
    layerPolicyMode: config.layerPolicyMode,
    // R7: turn-end next-step options and DONE-thread suggestions. Undefined config means the package default (enabled); PersonalAssistant itself defaults to disabled, so the surface opts in here.
    goalGraphSuggestMode: isGoalGraphSuggestEnabled(config.goalGraphSuggestMode) ? 'enabled' : 'disabled',
    planMode: config.planMode,
    memory: platform.memory,
    experienceStore: platform.experienceStore,
    checkpointStore: platform.checkpointStore,
    actionLock: platform.actionLock,
    reminderStore: platform.reminderStore,
    fileTools: platform.fileTools,
    shellTools: platform.shellTools,
    webTools: platform.webTools,
    actionTools: platform.actionTools,
    onDebugLog: platform.onDebugLog,
  }),
  gates: [
    { feature: 'activeProject', apply: (config, platform) => ({ activeProject: config.activeProject || platform.workspaceRoot }) },
    { feature: 'consolidateOnNewSession', apply: () => ({ consolidateOnNewSession: true }) },
    {
      feature: 'spendCap',
      apply: (config, platform) => (config.sessionCostLimitUsd !== undefined || config.sessionCallLimit !== undefined ? { spendCap: { sessionCostLimitUsd: config.sessionCostLimitUsd, sessionCallLimit: config.sessionCallLimit, ...(platform.features.limitsInSettings ? { raiseIn: 'settings' as const } : {}) } } : undefined),
    },
    { feature: 'ambiguityGuard', apply: (config) => ({ ambiguityGuardMode: config.ambiguityGuardMode }) },
  ],
})
