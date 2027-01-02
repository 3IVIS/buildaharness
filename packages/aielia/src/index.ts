export { PersonalAssistant } from './assistant.js'
export type { AssistantTurnResult, ProposerKind, PersonalAssistantOptions, AssistantProgress, AssistantTrace, AssistantSource, MemorySummary, TranscriptSearchHit, DebugLogEntry } from './assistant.js'
export type { MemoryStatus, MemoryInjection, AuditEntry, ConsolidationOutcome } from './memory-service.js'
export type { ConsolidationProposal } from './memory-consolidation.js'
export type { SessionDigest } from './episodic-digest.js'
export type { MemoryEvent, MemoryEventKind, ReasonCode, SourceRef, EventSink, EventFilter } from './memory-events.js'
export { InMemoryEventSink, MemoryEventSchema, factKey, foldDurable, filterEvents, formatMemoryEvents } from './memory-events.js'
export type { MemoryWriteMode } from './memory-governance.js'
export { MEMORY_WRITE_MODES, DEFAULT_MEMORY_WRITE_MODE, resolveMemoryWriteMode } from './memory-governance.js'
export type { GoalGraphState, GoalThreadView, GoalThreadVisibility, GoalTaskSummary } from './goal-graph-service.js'
export type { AnswerClaim, AnswerClaimSourceType, AnswerClaimVerificationStatus } from './answer-claim.js'
export { lowerConfidenceSourceLines } from './source-reliability.js'
export { classifyTurnIntent } from './turn-intent-classifier.js'
// The publicly-exported `RiskLevel` deliberately comes from turn-intent-classifier.js, not
// risk-classifier.js: it's the type that actually flows through AssistantTurnResult.riskLevel and
// TraceEvent's 'risk_classified' event (chat-ui's only consumer of this export), and includes
// 'UNKNOWN' for a classifier failure — risk-classifier.js's own (unexported) RiskLevel stays a
// separate, narrower LOW/MEDIUM/HIGH-only concept used solely for its per-message/per-task lexical
// fallback classification.
export type { TurnIntentClassification, TurnIntentContext, RiskLevel } from './turn-intent-classifier.js'
export { emptyDraft, orderedOptions, draftToAnswer, type QuestionDraft } from './ask-draft.js'
export { withCostEstimate } from '@buildaharness/runtime'
export { planUndo, type UndoPlan } from './undo-plan.js'
export { CONFIG_KEY_HELP, findInvalidNumericSettings, ENV_KEYS, ENUM_CHOICES, envOverridesFrom, envVarFor, normalizeLlmBackend, parseShellNetworkAllowlist, formatChoices, type EnvKeySpec, type EnvSurface } from './config-keys.js'
export { DROPPED_APPROVAL_NOTE, INTERRUPTED_APPROVAL_NOTE, BUSY_APPROVAL_NOTE, OPEN_ELSEWHERE_NOTE, FAILED_BEFORE_WARNING, APPROVAL_REFUSALS, type PendingApprovalView } from './pending-approval.js'
export { presentTurnResult, approvalLabels, NO_TRACE, DEFAULT_APPROVAL_REASON, DEFAULT_ESCALATION_REASON, defaultEscalationReason, DEFAULT_CLARIFICATION_REASON, MISSING_PLAN_APPROVAL_ID_REASON, type TurnPresentation, type TurnHints } from './turn-presentation.js'
export { parseUndoActionCommand, type UndoActionCommand } from '@buildaharness/runtime'
export { factStatusLabel } from './fact-extraction.js'
export { parseProjectCommand, type ProjectCommand } from '@buildaharness/runtime'
export { formatSpendCapStatus, RAISE_IN_SETTINGS } from './spend-cap.js'
export { buildAssistantOptions, CLI_FEATURES, DESKTOP_FEATURES, WEB_FEATURES, type AssistantPlatform, type AssistantFeatures } from './assistant-options.js'
export { checkProxyHealth } from './proxy-health.js'
export { redactUrlCredentials } from '@buildaharness/runtime'
export { createLlmClient, type LlmClientFactoryOptions } from './llm-client-factory.js'
export { COMMAND_REGISTRY, CLI_ONLY_FEATURES, commandKey, dispatchKeysFor, type CommandSpec, type CommandSurfaces, unhandledCommandNote, appCommandSuggestions } from './commands.js'
export { explainWhy, explainLayers, explainSources, explainSteps, explainPlan, explainCommand, verificationHealthLabel, answerClaimLabel, batchBudgetSummaryLine, EXPLAIN_COMMANDS, NO_PLAN_TEXT, NO_DRAFTED_PLAN_BUT_GOAL_TASKS_TEXT, type TurnExplainInput, type ExplainCommand } from './run-explain.js'
export { nodeDisplayName, nodeToLayer, buildWhyChain, LAYER_ORDER, LAYER_DISPLAY_NAME, LAYER_SHORT_CODE } from '@buildaharness/runtime'
export type { LayerSlug, WhyChainItem } from '@buildaharness/runtime'
export { classifyError, unreadMessage, saysWhereToFix } from './error-classifier.js'
export type { ErrorClassification } from './error-classifier.js'
export {
  FILE_TOOLS,
  READ_FILE_TOOL,
  LIST_DIRECTORY_TOOL,
  WRITE_FILE_TOOL,
  resolveInWorkspace,
  executeFileTool,
  stagePendingAction,
  loadPendingAction,
  applyPendingAction,
  discardPendingAction,
  PathOutsideWorkspaceError,
} from './file-tools.js'
export type {
  FileToolsContext,
  FileToolResult,
  PendingActionRecord,
  PendingActionPayload,
  ApplyPendingActionResult,
  ShellExecutionResult,
} from './file-tools.js'
export { SHELL_TOOLS, RUN_SHELL_COMMAND_TOOL, executeShellTool } from './shell-tools.js'
export type { ShellToolsContext, ShellStagingContext, ShellToolResult, ShellCommandExecutor } from './shell-tools.js'
export { ACTION_TOOLS, SEND_EMAIL_TOOL, executeActionTool, InvalidEmailArgsError } from './action-tools.js'
export type { ActionToolsContext, ActionStagingContext, ActionToolResult } from './action-tools.js'
export { createResendSender, formatEmailApprovalReason, isLikelyEmailAddress, EmailDeliveryError } from './email.js'
export type { EmailMessage, SendEmail, SendEmailResult, ResendSenderOptions } from './email.js'
export { createSmtpSender } from './email-smtp.js'
export type { SmtpSenderOptions } from './email-smtp.js'
export { WEB_TOOLS, WEB_SEARCH_TOOL, FETCH_URL_TOOL, executeWebTool, assertPublicHttpUrl, PrivateNetworkTargetError } from './web-tools.js'
export type { WebToolsContext, WebToolResult, WebSearchResult, DnsResolver } from './web-tools.js'
export { braveSearch } from '@buildaharness/runtime/web'
export type { BraveSearchOptions } from '@buildaharness/runtime/web'
export { buildClaudePrompt, claudeFailureMessage, stripJsonCodeFence, parseClaudeCliOutput, ALREADY_STAGED_ACTION_TOOL, stagedActionInput } from './claude-cli-prompt.js'
export type { ParsedClaudeCliOutput } from './claude-cli-prompt.js'
export { stripMcpToolPrefix, summarizeToolStep, summarizeSettledToolStep } from './tool-step.js'
export type { AssistantToolStep } from './tool-step.js'
export type { DecomposedTaskSpec } from './decomposition-classifier.js'
export { classifyToolYield } from './tool-yield-classifier.js'
export type { ToolYield } from './tool-yield-classifier.js'
export { buildPlanFromTemplate } from './plan-builder.js'
export type { Plan } from './plan-builder.js'
export { loadTemplate, listTemplateNames } from './plan-templates/index.js'
export type { PlanTask, PlanTemplate } from './plan-templates/index.js'
export {
  loadActivePlan,
  createPlanRecord,
  savePlan,
  abandonPlan,
  updatePlanFromRun,
  planCompletionPct,
  computePlanPosition,
  nextPendingTask,
  formatPlanProgress,
} from './plan-store.js'
export type { PlanRecord, PlanTaskRecord, PlanPosition, PlanMode } from './plan-store.js'
// P7 (the internal plan) — chat-ui's PlanApprovalCard and the CLI's
// `/plan approve`/`/plan edit` commands both need to construct the same decision/edits shape
// `PersonalAssistant.turn(message, { planApprovalId, planDecision, planEdits })` and
// PlanApprovalService.resolvePendingPlanApproval consume.
export type { PlanDecision, PlanApprovalEdits, PendingPlanView } from './plan-approval-service.js'
export { resolveConfig, validateConfig, ConfigValidationError, DEFAULT_CONFIG, CONFIG_KEYS } from './config.js'
export type { AssistantConfig, ConfigStore, ResolvedConfig } from './config.js'
export { LAYER_SETTINGS, applyLayerSettings, effectiveState, withLayerChoice, sanitizeLayerChoices, formatLayerListing, findLayer, followersOf, unmetRequirements, layerWarnings, isToggleable, LayerSettingError } from './layer-settings.js'
export type { LayerSetting, LayerGroup, LayerChoices, AppliedLayers } from './layer-settings.js'
export { ADVISOR_LAYER_IDS, SURFACE_REGISTRY, KERNEL_PATHS, protectedLayers, isAdvisorLayerId, layerSurfaces, findSurface, isKernelPath, kernelOverlaps } from './harness-surfaces.js'
export type { AdvisorLayerId, SurfaceSpec, SurfaceClass, SurfaceBeacon, SurfaceValueSchema } from './harness-surfaces.js'
export { SUGGESTION_STATUSES, SUGGESTION_TIERS, suggestionFromJSON, suggestionFingerprint, isNoopSuggestion } from '@buildaharness/runtime'
export type { HarnessSuggestion, SuggestionStatus, SuggestionTier, SuggestionChange, SuggestionValidity, SuggestionDecision } from '@buildaharness/runtime'
export { validateSuggestion, DEFAULT_EDIT_SIZE_CAP } from './suggestion-validator.js'
export type { RejectionReason, ValidationContext, ValidationResult } from './suggestion-validator.js'
export { resolveOneLoopMode, normalizeOneLoopMode, DEFAULT_ONE_LOOP_MODE } from './one-loop-flag.js'
export type { OneLoopMode } from './one-loop-flag.js'
export { resolveAskMode, normalizeAskMode, DEFAULT_ASK_MODE } from './ask-mode-flag.js'
export type { AskMode } from './ask-mode-flag.js'
export { resolveAmbiguityGuardMode, normalizeAmbiguityGuardMode, DEFAULT_AMBIGUITY_GUARD_MODE } from './ambiguity-guard-flag.js'
export type { AmbiguityGuardMode } from './ambiguity-guard-flag.js'
export { resolvePlanMode, normalizePlanMode, DEFAULT_PLAN_MODE, PLAN_MODE_HELP } from './plan-mode-flag.js'
export type { PlanRolloutMode } from './plan-mode-flag.js'
export { resolveGoalGraphMode, normalizeGoalGraphMode, isGoalGraphEnabled, DEFAULT_GOAL_GRAPH_MODE } from './goal-graph-flag.js'
export type { GoalGraphMode } from './goal-graph-flag.js'
export { resolvePlanGraphMode, normalizePlanGraphMode, isPlanGraphEnabled, DEFAULT_PLAN_GRAPH_MODE } from './plan-graph-flag.js'
export type { PlanGraphMode } from './plan-graph-flag.js'
export { planToSnapshot } from '@buildaharness/runtime'
export type { PlanSnapshot, PlanSnapshotResult } from '@buildaharness/runtime'
export type { NextStepSuggestion } from './next-step-proposer.js'
export { resolveGoalGraphSuggestMode, normalizeGoalGraphSuggestMode, isGoalGraphSuggestEnabled, DEFAULT_GOAL_GRAPH_SUGGEST_MODE } from './goal-graph-suggest-flag.js'
export type { GoalGraphSuggestMode } from './goal-graph-suggest-flag.js'
export { resolveLayerPolicyMode, normalizeLayerPolicyMode, isAdaptivePolicyEnabled, isPolicyRecordingEnabled, isLayerPolicyMode, resolveLayerPolicyModeFromConfig, DEFAULT_LAYER_POLICY_MODE } from './layer-policy-flag.js'
export type { LayerPolicyMode } from './layer-policy-flag.js'
export { resolveEscalationPlan, turnPolicyBudget, escalationEnabled, explicitEnvOverride, SEMANTIC_ESCALATIONS, harnessGatePolicy, injectionDetectionEnabled, decisionNote } from './layer-policy-wiring.js'
export { MessageInbox as LiveSteeringChannel } from '@buildaharness/runtime'
export type { InboxMessage as SteeringEvent } from '@buildaharness/runtime'
export { AskClarificationService } from './ask-clarification-service.js'
export type { AskClarificationPendingState } from './ask-clarification-service.js'
// Q5 (the internal plan) — chat-ui renders the ask-question batch
// carried on a needs_clarification AssistantTurnResult and must build an AskResponse to resume
// it, so these harness-owned shapes/helpers are re-exported here the same way RiskLevel is above:
// chat-ui depends on @buildaharness/aielia only, never @buildaharness/harness directly.
export { validateAskResponse, MAX_QUESTIONS_PER_BATCH, MIN_OPTIONS_PER_QUESTION, MAX_OPTIONS_PER_QUESTION } from '@buildaharness/harness'
export type { AskQuestion, AskQuestionOption, AskAnswer, AskResponse } from '@buildaharness/harness'
// Deterministic, network-free ILLMClient for tests and demos — see the internal plan phase B1.
export { createScriptedLLMClient } from './scripted-llm-client.js'
export type { ScriptedLLMClientScript } from './scripted-llm-client.js'
// Pure, browser-safe formatters — deliberately NOT cli-config.ts/cli-session.ts's env-var-specific
// exports (formatHelp, formatStatus, CLI_COMMANDS_HELP), which are CLI-syntax-specific
// (e.g. "/model [name]") and have no GUI equivalent. These are plain data-in/text-out
// formatters with no Node-only imports, reused as-is by chat-ui's header Export button and
// Settings > Diagnostics section so the CLI and GUI never drift into two descriptions of the
// same facts.
export { formatUndoLogListing, formatMemoryExport, defaultMemoryExportFilename, formatMemorySummary, formatMemoryHistory, formatMemoryArchive, formatMemoryInjection, formatMemoryStatus, memoryStatusChecks, formatSearchResults, formatGoalGraphState, formatCostSummary, formatDoctorReport, formatTranscriptMarkdown, defaultExportFilename } from './cli-session.js'
export type { CostSummaryInfo, DoctorCheck } from './cli-session.js'
export { estimateCostUsd } from '@buildaharness/runtime'
// First-run setup pieces shared by the CLI (first-run.ts) and chat-ui's SetupWizard — browser-safe.
export { PROVIDER_SETUP, providerSetup, SETUP_GUIDES, getProviderSetup, cleanApiKey, checkApiKeyFormat, testApiKey } from './provider-setup.js'
export type { KeyedBackend, ProviderSetupInfo, SetupGuide, KeyTestResult } from './provider-setup.js'

// Aielia Write: state the writer gives in chat (plans/aielia_write_article_model_plan.html, section 8)
export { WriterChatStateSchema, WriterCommentSchema, WriterCorrectionSchema, WRITER_CHAT_STATE_VERSION, createEmptyWriterChatState, applyCaptureOps, renderWriterChatBlock } from './writer/writer-chat-state.js'
export type { WriterChatState, WriterComment, WriterCorrection, ArticleRef, CaptureOp, ApplyResult } from './writer/writer-chat-state.js'
export { ACTIVITY_KEY, MAX_ACTIVITY_RECORDS, addRecord, activityReport, createActivityLog, summarizeActivity, isJobRecord, typicalMs, usuallyText, MIN_RUNS_FOR_TYPICAL } from './writer/write-activity.js'
export type { ActivityLog, ActivitySummary, JobOutcome, JobRecord, KindSummary } from './writer/write-activity.js'
export { summarizeSectionChange, describeSectionChange, NAME_OPEN, NAME_CLOSE } from '@buildaharness/runtime'
export type { SectionChange } from '@buildaharness/runtime'
export { readWriterIntent } from './writer/writer-intent.js'
export type { ChatIntent, WriterIntent } from './writer/writer-intent.js'
export { chatHistoryMessages } from '@buildaharness/runtime'
export type { ChatTurn } from '@buildaharness/runtime'
export { captureChatState } from './writer/writer-chat-capture.js'
export type { CaptureResult, CaptureStatus } from './writer/writer-chat-capture.js'
// Aielia Write: the article model, its rules, folder format and stored sources
export { ArticleMetaSchema, SectionSchema, ClaimSchema, SourceSchema, LinkSchema, SuggestionSchema, ARTICLE_META_VERSION, createArticleMeta, parseArticleMeta } from './writer/article-model.js'
export type { ArticleMeta, Section, Claim, Source, Link, Suggestion, Idea, SourceStatus, ReviewState, LoadResult } from './writer/article-model.js'
export { parseSections, reconcileSections } from './writer/article-sections.js'
export type { ReconcileResult, ParsedHeading } from './writer/article-sections.js'
export { effectiveSourceStatus, editClaimText, setSectionReview, removeLink, confirmLink, checkIntegrity, computeReadiness, createSnapshot, restoreSnapshot } from './writer/article-rules.js'
export type { Actor, Problem, Readiness, Snapshot } from './writer/article-rules.js'
export { openWork } from './writer/article-open-work.js'
export { citedSourceCount, markdownWithSources } from './writer/article-cite.js'
export { estimateResolve } from './writer/write-estimate.js'
export { serializeArticle, loadArticleFolder } from './writer/article-folder.js'
export type { ArticleFolder, ArticleBundle, FolderLoad } from './writer/article-folder.js'
export { fingerprintPassage, createSource, applyRecheck, acceptNewPassage } from './writer/article-sources.js'
export { extractClaims, batchSections } from './writer/article-claims.js'
export type { ExtractionResult } from './writer/article-claims.js'
export { checkClaimSupport, sourcesForClaim, needsAutoCheck } from './writer/article-support.js'
export type { SupportCheck, SupportVerdict } from './writer/article-support.js'
export { resolveChange, assessSourceChange, linkedSectionIds } from './writer/article-resolver.js'
export type { Change, ResolveResult, SourceImpact, SourceChangeResult } from './writer/article-resolver.js'
export { processWriterMessage, recordWriterMessage, createMemoryWriterChatPort } from './writer/writer-chat-turn.js'
export type { WriterChatPort } from './writer/writer-chat-turn.js'
export { proposeSuggestion, refreshSuggestions, acceptSuggestion, rejectSuggestion } from './writer/article-suggestions.js'
export type { SuggestionResult } from './writer/article-suggestions.js'
export type { SourceCandidate, SourceRecheckReport } from './writer/article-service.js'
export { githubRepoReader, parseGithubRepoAddress } from '@buildaharness/runtime'
export type { RepoReader, GithubRepoSpec } from '@buildaharness/runtime'
export type { ChatStageListener } from './writer/article-service.js'
export { ArticleService, createArticleChatPort, createMemoryArticleStore, serializeByArticle, CHANGED_WHILE_TYPING } from './writer/article-service.js'
export type { ArticleStore, ArticleServiceOptions, UpdateOutcome, ChatEditResult, OutlineEditResult } from './writer/article-service.js'
export { createMemoryAdapterArticleStore } from './writer/article-memory-store.js'
export { suggestEdits } from './writer/article-edit-suggest.js'
export type { EditSuggestResult } from './writer/article-edit-suggest.js'
export { WritePermissionsSchema, DEFAULT_WRITE_PERMISSIONS, loadPermissions, savePermissions, createSpendMeter, withSpendCap, SpendCapReachedError } from './writer/write-permissions.js'
export type { WritePermissions, SpendMeter, SpendSnapshot, SettingsStore, CountedUsage } from './writer/write-permissions.js'
export { diffForDisplay, inlineDiff, diffLines, compareVersions, addSnapshot, isLargeChange, MAX_CHECKPOINTS, MAX_AUTOSAVES, AUTOSAVE_LABEL } from './writer/article-history.js'
export { autosaveStep, type AutosaveStep } from './writer/article-autosave.js'
export type { DiffLine, DisplayLine, InlinePart, VersionComparison, VersionSide } from './writer/article-history.js'
export { summarizeChange } from './writer/article-history.js'
export type { ChangeSummary } from './writer/article-history.js'
export { proposeDependencies, addDrawnLink, dependenciesOf, wouldCycle, DEPENDENCY_KINDS, DEPENDENCY_LABEL } from './writer/article-dependencies.js'
export type { DependencyKind, DependencyProposal, SectionDependencies, AddLinkResult } from './writer/article-dependencies.js'
export { textUnitAt, claimsInRange, attachSourceToText, proposeSourceLinks } from './writer/article-source-links.js'
export type { TextUnit, TextRange, AttachResult, SourceLinkProposal } from './writer/article-source-links.js'
export { suggestedModels, modelLabel, CLI_DEFAULT_LABEL, defaultWriteModels } from './writer/write-models.js'
export type { WriteModelDefaults } from './writer/write-models.js'
export { addIdea, editIdea, setIdeaState, removeIdea, suggestIdeas } from './writer/article-ideas.js'
export type { IdeaSuggestion } from './writer/article-ideas.js'
export { setBrief, applyProfile, cleanProfile, renderStyleGuide, loadProfiles, saveProfile, deleteProfile } from './writer/article-style.js'
export { folderFileAddress, pathInFolder, walkFolder, folderFromFsBackend, folderFromListing, matchFolderFiles, isSkippedFolder, type FolderReader } from '@buildaharness/runtime'
export { verifyTargets, lookupNote, currentLookup, summarizeVerify, summarizeArticleSources, DEFAULT_VERIFY_LIMIT, type VerifyEntry, type VerifyOutcome, type VerifyReport } from './writer/article-verify.js'
export { htmlToMarkdown, looksLikeHtml } from '@buildaharness/runtime/web'
export { pageToArticle, sourceKindForFile, documentFormatForFile, parseLineRange, parseRepoFileLink, sliceLines, excerptFor, type LineRange } from './writer/article-sources.js'
export { CALL_TYPES, callTypeLabel, classifyCall } from './writer/write-spend.js'
export type { CallType } from './writer/write-spend.js'
export { claimMarks } from './writer/article-marks.js'
export { expandSelection, unitOfSelection, type SelectionRange, type SelectionUnit } from './writer/article-selection.js'
export { outlineOf, expandOutlineSelection, outlineToText, applyOutlineText, renameHeadingInText, type OutlineEntry } from '@buildaharness/runtime'
export { revisionsOfText, type TextRevision, type TextRevisions, type VersionText } from '@buildaharness/runtime'
export { shouldDeriveStyle, STYLE_DERIVE_MIN_WORDS } from './writer/article-style-derive.js'
export { textPieces, describeAt, type TextPiece } from './writer/article-decorations.js'
export type { ClaimMark, MarkTone } from './writer/article-marks.js'
export type { Brief, StyleProfile } from './writer/article-model.js'
export { WRITE_PARAMETERS, PARAMETER_GROUPS, findParameter, adjustmentInstruction, adjustmentChoices, adjustmentFromText } from './writer/write-parameters.js'
export type { WriteParameter, ParameterGroup, ParameterKind } from './writer/write-parameters.js'
export { addCommentOnText, commentsInRange, refreshComments } from './writer/article-comments.js'
export { collectIssues, issuesInRange, issueCount, checkableClaims, unsupportedClaims, ISSUE_CATEGORIES } from './writer/article-issues.js'
export type { IssueBatch, IssueItem, IssueCategory } from './writer/article-issues.js'

// Aielia Write: the checklist and sentences shown while a background model call runs
export { workPlan, checklistAt, stageSentence, elapsedText, changedRange, litRange, claimResultLine, recentResults } from './writer/work-progress.js'
export type { WorkKind, WorkPlan, StepState, ChecklistItem, ResultLine, ResultTone } from './writer/work-progress.js'
export { modelFailureHint, DEFAULT_MODEL_HINT, CLAUDE_SIGN_IN_HINT } from './writer/model-failure-hint.js'

// First-run terms notice wording + version, shared with chat-ui's desktop gate — browser-safe.
export { TERMS_VERSION, TERMS_URL, PRIVACY_URL, DESKTOP_TERMS_BODY, AI_DISCLOSURE, AI_PROVENANCE_FILE, AI_PROVENANCE_COMMENT } from './terms-text.js'
export * from './batch-request.js'
export {
  EMAIL_MODEL_VERSION,
  ProviderKindSchema,
  AccountSchema,
  FolderKindSchema,
  FolderSchema,
  AddressSchema,
  AttachmentSchema,
  MessageFlagsSchema,
  MessageSchema,
  ThreadSchema,
  TriageCategorySchema,
  TriageSchema,
  TodoStatusSchema,
  TodoItemSchema,
  FilingMatchSchema,
  FilingActionSchema,
  FilingRuleSchema,
  ReplyDraftEditSchema,
  ReplyDraftSchema,
  EmailActionTypeSchema,
  EmailActionSchema,
  parseRecord,
  parseAccount,
  parseFolder,
  parseThread,
  parseMessage,
  parseTriage,
  parseTodoItem,
  parseFilingRule,
  parseReplyDraft,
  parseEmailAction,
  type ProviderKind,
  type Account,
  type FolderKind,
  type Folder,
  type Address,
  type Attachment,
  type MessageFlags,
  type Message,
  type Thread,
  type TriageCategory,
  type Triage,
  type TodoStatus,
  type TodoItem,
  type FilingMatch,
  type FilingAction,
  type FilingRule,
  type ReplyDraftEdit,
  type ReplyDraft,
  type EmailActionType,
  type EmailAction,
  type ParseResult,
} from './mail-contract.js'
export {
  EmailProviderError,
  type EmailProviderErrorCode,
  type PageOptions,
  type Page,
  type SearchQuery,
  type DraftInput,
  type MessageChange,
  type ChangeSet,
  type MessageLocator,
  type EmailProvider,
} from './mail-contract.js'
export {
  DEFAULT_PERMISSIONS,
  normalisePermissions,
  GuardedProvider,
  type AccountPermissions,
} from './mail-contract.js'
export {
  AccountStoreError,
  AccountStore,
  nextSignInState,
  describeSignInState,
  type RouteId,
  type ImapServerRecord,
  type AccountRecord,
  type AccountSettings,
  type SignInState,
  type SignInEvent,
} from './mail-contract.js'
export * from './email/imap-sign-in.js'
export {
  SYNTHETIC_CATEGORIES,
  seededRandom,
  SYNTHETIC_OWNER,
  generateSyntheticMailbox,
  type SyntheticCategory,
  type SyntheticMailbox,
  type SyntheticOptions,
} from './mail-testkit-contract.js'
export { FakeEmailProvider } from './mail-testkit-contract.js'
export {
  HostileKindSchema,
  ForbiddenOutcomeSchema,
  ExpectedOutcomeSchema,
  HostileItemSchema,
  parseHostileItem,
  OVERSIZED_BODY_BYTES,
  buildHostileSet,
  loadHostileSet,
  hostileMessages,
  type HostileKind,
  type ForbiddenOutcome,
  type ExpectedOutcome,
  type HostileItem,
  type LoadHostileResult,
} from './mail-testkit-contract.js'
export {
  matchesMessageQuery,
  InMemoryEmailCache,
  type MessageQuery,
  type Window,
  type WindowResult,
  type EmailCache,
  type EmailCacheFactory,
} from './mail-contract.js'
export { GMAIL_API_BASE, GmailEmailProvider, type GmailProviderOptions } from './mail-contract.js'
export {
  GRAPH_API_BASE,
  GRAPH_FOLDER_CATEGORY_PREFIX,
  GraphEmailProvider,
  type GraphProviderOptions,
} from './mail-contract.js'
export {
  LIST_BODY_CAP,
  classifyFolders,
  ImapEmailProvider,
  type ImapCommand,
  type ImapTransport,
  type ImapProviderOptions,
} from './mail-contract.js'
export { ImapFixtureServer, type ImapFixtureOptions } from './mail-testkit-contract.js'
export { IMAP_PRESETS, imapPreset, type ImapPreset } from './mail-contract.js'
export * from './email/providers/tauri-imap-transport.js'
export {
  PROVIDER_CONFORMANCE_CHECKS,
  runProviderConformance,
  type ProviderFactory,
  type ProviderConformanceCheck,
} from './mail-testkit-contract.js'
export {
  LARGE_CACHE_SIZE,
  LARGE_WINDOW_BOUND_MS,
  conformanceMessage,
  CACHE_CONFORMANCE_CHECKS,
  type CacheConformanceCheck,
} from './mail-testkit-contract.js'
export * from './email/indexeddb-cache.js'
export * from './email/tauri-sqlite-cache.js'
export * from './email/tauri-mail-client.js'
export {
  networkFromFetch,
  type NetworkRequest,
  type NetworkResponse,
  type NetworkPort,
  type FetchLike,
} from './mail-contract.js'
export {
  SecretStoreError,
  InMemorySecretStore,
  SessionFallbackSecretStore,
  IndexedDbSecretStore,
  type SecretStore,
} from './mail-contract.js'
export {
  SignInNeededError,
  TOKEN_EXPIRY_SKEW_MS,
  ShortLivedTokenSource,
  RefreshTokenSource,
  type TokenSource,
  type StoredAccessToken,
  type RefreshTokenSourceOptions,
} from './mail-contract.js'
export {
  GOOGLE_OAUTH_ENDPOINTS,
  MICROSOFT_OAUTH_ENDPOINTS,
  OAuthError,
  pkceChallenge,
  OAuthSignIn,
  type OAuthProviderEndpoints,
  type OAuthCrypto,
  type OAuthSignInOptions,
  type OAuthErrorCode,
} from './mail-contract.js'
export {
  MailPrivacySchema,
  DEFAULT_MAIL_PRIVACY,
  loadMailPrivacy,
  saveMailPrivacy,
  applyMailPrivacy,
  senderExcluded,
  folderExcluded,
  mayReadText,
  mayReadMessage,
  type MailPrivacy,
  type FolderRef,
} from './mail-contract.js'
export { buildMailModelInput, type MailField, type MailModelInput } from './mail-contract.js'
export {
  MAIL_UNTRUSTED_PROMPT,
  MAIL_OVERSIZED_CHARS,
  findLinkMismatches,
  structuralMailFlags,
  assessMail,
  type MailFlagKind,
  type MailFlag,
  type MailInjectionJudge,
} from './mail-contract.js'
export * from './email/send.js'
export * from './email/triage.js'
export {
  EMPTY_MAIL_CONTEXT,
  chipKey,
  chipLabel,
  addChip,
  removeChip,
  hasThisChip,
  resolveContext,
  type MailChip,
  type MailContext,
  type ResolvedContext,
} from './mail-contract.js'
export * from './email/mail-tools.js'
export {
  TODO_GROUPS,
  TODO_GROUP_LABEL,
  todoGroupLabel,
  replyItemId,
  waitingItemId,
  scoreTriage,
  groupFor,
  recordCorrection,
  buildTodoList,
  sortTodo,
  groupTodo,
  smartFolders,
  folderGroups,
  reasonFor,
  dropCorrection,
  type TodoGroup,
  type TodoCorrectionKind,
  type TodoCorrection,
  type ScoredTodo,
  type TodoThread,
  type TodoInputs,
  type Scores,
  type SmartFolderId,
  type SmartFolder,
} from './mail-contract.js'
export * from './email/mail-intent.js'
export {
  EMPTY_MAIL_CHAT_STATE,
  createMemoryMailChatPort,
  recordMailNote,
  removeMailNote,
  notesFor,
  buildMailSystemPrompt,
  type MailNoteTarget,
  type MailNote,
  type MailChatState,
  type MailChatPort,
  type MailKeyValueStore,
  type RecordNoteResult,
} from './mail-contract.js'
export {
  EMAIL_SUBCOMMANDS,
  emailUsageLines,
  parseEmailCommand,
  formatEmailCommand,
  type EmailSubcommand,
  type EmailCommand,
} from './mail-contract.js'
export * from './email/offline-session.js'
export * from './email/app.js'
export * from './email/accounts-app.js'
export {
  localAccountId,
  loadLocalAccounts,
  saveLocalAccounts,
  removeLocalAccountList,
  loadLocalPrivacy,
  windowFor,
  type LocalAccountEntry,
  nextMailFirstRunStep,
  type MailFirstRunStep,
  type MailFirstRunState,
} from './mail-contract.js'
export * from './email/voice.js'
export * from './email/draft.js'
export { BULK_CEILING_PER_TURN, EmailActionError, EmailActionLog, TurnCeiling, applyChange, applyToState, describeChange, previewChange, undoAction } from './email/action-log.js'
export type { EmailChange, MessageState, ActionEntry, PreviewRow, BulkPreview, UndoConflict, UndoResult, ActionContext, EmailAction as MailActionRecord } from './email/action-log.js'
export * from './email/organise-tools.js'
export * from './email/rules.js'
export {
  NO_ACTION_CATEGORIES,
  GATE_REASON_TEXT,
  threadEligibility,
  correspondentsOf,
  createRuleGate,
  eligibleMessageIds,
  type GateRecords,
  type GateVerdict,
  type RuleGate,
} from './mail-contract.js'
export { normaliseSubject, groupConversations, type ConversationOptions } from './mail-contract.js'
export {
  REVIEW_WINDOW_DAYS,
  ReviewWindowSchema,
  REVIEW_WINDOWS,
  DEFAULT_REVIEW_WINDOW,
  TASK_DAYS,
  daysPhrase,
  reviewWindowLabel,
  windowSince,
  reviewWindowKeys,
  loadReviewWindow,
  saveReviewWindow,
  syncForWindow,
  type ReviewWindow,
  type TaskDays,
  type WindowSyncResult,
} from './mail-contract.js'
export {
  threadsToReview,
  estimateCatchUp,
  loadThread,
  runCatchUp,
  needsResponse,
  catchUpParts,
  catchUpSummary,
  type CatchUpDeps,
  type CatchUpProgress,
  type CatchUpEstimate,
  type CatchUpItem,
  type CatchUpResult,
} from './mail-contract.js'
export * from './email/junk.js'
export {
  SEARCH_SCOPES,
  searchMail,
  type SearchScope,
  type MailSearchQuery,
  type SearchHit,
  type MailSearchDeps,
  type MailSearchResult,
} from './mail-contract.js'
export * from './email/workbench.js'
export * from './email/filing-suggestions.js'
export {
  existingDest,
  newDest,
  isExisting,
  isNew,
  initialChoices,
  rowsOf,
  destName,
  reviewGroups,
  setThread,
  setMany,
  movePlan,
  plannedCount,
  type Destination,
  type Choice,
  type Choices,
  type ReviewGroup,
  type MovePlan,
} from './mail-contract.js'
export * from './email/sender-profile.js'
export { mapLimit } from '@buildaharness/runtime'
export { buildQuestionSet, type QuestionKind, type MailQuestion } from './mail-testkit-contract.js'
export {
  LocalSourceError,
  mapLocalSourceError,
  classifyLocalFolder,
  RESOLVE_FOLDERS_SYSTEM_PROMPT,
  resolveFolderKinds,
  inferOwnAddress,
  recentInboxCounts,
  type LocalSourceErrorCode,
  type LocalAccountInfo,
  type LocalDiscovery,
  type LocalMailboxRow,
  type LocalMessageFilter,
  type LocalMessageRow,
  type LocalMessagePage,
  type LocalRecipientRow,
  type LocalStateMark,
  type LocalRowState,
  type LocalBody,
  type LocalMailSource,
} from './mail-contract.js'
export { FIXTURE_LOCAL_ACCOUNT, FixtureLocalSource } from './mail-testkit-contract.js'
export * from './email/tauri-local-mail.js'
export {
  isLocalOnlyAccount,
  LocalMailProvider,
  type LocalMessageRef,
  type LocalMailActions,
  type LocalMailProviderOptions,
} from './mail-contract.js'
export {
  tauriScriptRunner,
  US,
  RS,
  pathArg,
  bareMessageId,
  explainScriptError,
  AppleMailActions,
  type ScriptKind,
  type ScriptRunner,
  type ScriptInvoke,
  type MailAccountDetails,
} from './mail-contract.js'
export {
  SsoInteractionRequired,
  GRAPH_MAIL_SCOPES,
  ssoTokenSource,
  tauriSsoBroker,
  type SsoUnavailableReason,
  type SsoAvailability,
  type SsoRequest,
  type SsoToken,
  type SsoBroker,
  type SsoTokenSourceOptions,
  type SsoInvoke,
} from './mail-contract.js'
export * from './email/mail-spend.js'
export {
  MailPermissionsSchema,
  DEFAULT_MAIL_PERMISSIONS,
  MAIL_PERMISSIONS_KEY,
  mailPrivacyKey,
  loadMailPermissions,
  saveMailPermissions,
  REVOKE_STEPS,
  revokeInstructions,
  disconnectAccount,
  deleteAllMailData,
  type MailPermissions,
  type RemovableSettings,
  type MailDataDeps,
  type DisconnectResult,
} from './mail-contract.js'
export { withMailSpendCap, createCappedMailModel } from './mail-spend-bridge.js'
export { createMailSpendMeter } from './mail-spend-bridge.js'
export { admit, quantise, confidenceTerm, DEFAULT_GATE_CONFIG } from '@buildaharness/runtime'
export type { GateInput, GateConfig, GateResult, AdmissionReason as GateReason, GateReasonCode, PartitionInput, PartitionSummary, ArmRecord, ArmResults, ArmVersions } from '@buildaharness/runtime'
export { describeEvidence, fixBreakList } from '@buildaharness/runtime'
export type { SuggestionEvidence, EvidenceLine, EvidenceSelection, EvidenceActivation, EvidenceAttribution, EvidenceImprovement } from '@buildaharness/runtime'
export { SuggestionArchive, DEFAULT_ARCHIVE_RETENTION_MS, DEFAULT_ARCHIVE_MAX_ENTRIES } from '@buildaharness/runtime'
export type { ArchiveEntry, NewArchiveEntry, ArchiveOptions } from '@buildaharness/runtime'
export { FRAGMENT_PHASES, FRAGMENT_SLOT_CAP, PROTECTED_BASE_PARAGRAPH, EMPTY_FRAGMENTS, loadInstructionFragments, parseFragments, renderFragmentBlock, withInstructionFragments } from '@buildaharness/runtime'
export type { InstructionFragments, FragmentPhase, FragmentLoader } from '@buildaharness/runtime'
export { PROCEDURE_CLASSES, EVIDENCE_STATUSES, PROCEDURE_LIMITS, parseProcedureEntry, parseProcedureLibrary, matchProcedures, renderProcedureHint, withProcedureHint, procedureBody } from '@buildaharness/runtime'
export type { ProcedureEntry, ProcedureClass, ProcedureEvidenceStatus, ProcedureParse } from '@buildaharness/runtime'
export { DEFAULT_LIFECYCLE_CONFIG, emptyLifecycleState, loadedProcedures, addDraft, applyCuratorOp, promotableDrafts, curateDrafts, recordCarryEvent, recordRound, retireItems, driftFlags } from '@buildaharness/runtime'
export type { LifecycleConfig, ProcedureDraft, ProcedureStats, ProcedureLifecycleState, CuratorOp, ProcedureCurator } from '@buildaharness/runtime'
export { ADVISOR_SURFACE_REGISTRY, DATA_SURFACES, HARNESS_CORE_ALLOWLIST, VETTED_FEATURE_PRESETS, VETTED_BACKENDS, UNREGISTERED_SURFACE_IDS, isHarnessCoreKeyAllowed, checkCapabilityGrant, checkSurfaceValue, dataSurfaceKernelOverlaps } from './advisor-data-surfaces.js'
export type { GrantCheck } from './advisor-data-surfaces.js'

export { WORKPLAN_VERSION, WORKPLAN_DEPENDENCY, WorkplanSchema, WorkplanTaskSchema, WorkplanLinkSchema, WorkplanIssueSchema, WorkplanStatusSchema, readWorkplan, createWorkplan } from './planner/model.js'
export type { Workplan, WorkplanTask, WorkplanLink, WorkplanIssue, WorkplanStatus } from './planner/model.js'
export { WorkplanOperationSchema, workplanRules, workplanItems, workplanFromItems, applyWorkplanOperations, previewWorkplanChange, workplanStatuses, workplanView, moveUnfinishedOps, planRefusalText, PREVIEW_TASK_LIMIT } from './planner/operations.js'
export type { WorkplanOperation, WorkplanAuthor, WorkplanHeader, WorkplanItem, WorkplanApplyResult, PreviewReason, WorkplanPreview, WorkplanCheck, WorkplanFinding, WorkplanView } from './planner/operations.js'
export { planDocumentMarkdown, exportWorkplanMarkdown, exportWorkplanJson, exportWorkplanCsv, importWorkplan, appendWorkplan } from './planner/exchange.js'
export type { WorkplanImportResult } from './planner/exchange.js'
export { planStoreFor } from './planner/plan-store.js'
export type { PlanBundle, PlanRef, WorkplanSnapshot, PlanStore } from './planner/plan-store.js'
export { createPlanStoreService, PLAN_UNDO_LIMIT } from './planner/plan-service.js'
export type { PlanStoreService, PlanChangeResult, PlanStepResult, PlanRecordList, PlanRecordOp, PlanRecordChange } from './planner/plan-service.js'
export { planContextSource, recordPlanMessage, buildPlanAssistantOptions, runPlanChatTurn } from './planner/chat.js'
export type { PlanChatPort, PlanChatTurn } from './planner/chat.js'
export { changePlanByMessage, acceptPlanProposal, describePlanChange, proposeMoveToToday, MOVE_TO_TODAY_LABEL } from './planner/changes.js'
export type { PlanChangePort, PlanChangeOutcome, PlanProposal } from './planner/changes.js'
export { draftPlanByMessage, PLAN_DRAFT_QUESTION_LIMIT } from './planner/drafting.js'
export type { PlanDraftPending, PlanDraftOutcome } from './planner/drafting.js'
export { reviewPlan, fixPlanIssue, PLAN_REVIEW_KINDS } from './planner/review.js'
export type { PlanReviewOutcome, PlanReviewKind } from './planner/review.js'
export { namePlanTasks } from './planner/names.js'
export { readPlanIntent, PLAN_INTENTS } from './planner/intent.js'
export type { PlanIntent, PlanIntentReading, PlanIntentInput } from './planner/intent.js'
export { filterPlanTasks, planToday, planChain, planOwners, planCalendarDates, comparePlans, NO_PLAN_FILTER } from './planner/views.js'
export type { PlanFilter, PlanToday, PlanComparison } from './planner/views.js'
export { renderPlanContext, PLAN_CONTEXT_BUDGET_CHARS, PLAN_CONTEXT_MIN_CHARS } from './planner/context.js'
export type { PlanContext, PlanContextOptions } from './planner/context.js'
export { PLAN_TOOL_NAMES, PLAN_CALL_TYPES, PLAN_ACTIVITY_KEY, classifyPlanCall, planCallTypeLabel, planWorkPlan } from './planner/spend.js'
export type { PlanWorkKind } from './planner/spend.js'
export { ROUTINE_VERSION, ROUTINE_STEP_PARAMS, DEFAULT_ROUTINE_LIMITS, RoutineSchema, RoutineStepSchema, RoutineScheduleSchema, RoutineRuleSchema, RoutineLimitsSchema, RoutineRunSchema, RoutineRunStateSchema, readRoutine, readRoutineRun, createRoutine, unattendedRecipients, routineRecipients, allowSending } from './routines/model.js'
export type { Routine, RoutineStep, RoutineStepType, RoutineRun } from './routines/model.js'
export { RoutineOperationSchema, routineRules, routineItems, routineFromItems, applyRoutineOperations, withNextRevision } from './routines/operations.js'
export type { RoutineOperation, RoutineHeader, RoutineItem, RoutineApplyResult } from './routines/operations.js'
export { routineProblems } from './routines/checks.js'
export { routineFromReminder, REMINDER_REPEATS, type ReminderRepeat } from './routines/from-reminder.js'
export type { RoutineProblem, RoutineProblemCode } from './routines/checks.js'
export { routinePlan, routineNodeId, createRoutineRun, advanceRoutineRun } from './routines/compile.js'
export type { RoutineRunPorts } from './routines/compile.js'
export { createRoutineNodes, routineStepsMissingHere } from './routines/steps.js'
export type { RoutineStepPorts } from './routines/steps.js'
export { ROUTINES_USAGE, parseRoutinesCommand, runRoutinesCommand, routineRunLine } from './routines/command.js'
export type { RoutinesCommand, RoutinesCommandPorts, RoutinesReply } from './routines/command.js'
export { createFileRoutineStore, createRoutineStore, freeRoutineName, ROUTINE_RUN_RETENTION } from './routines/store.js'
export type { RoutineStore, FileRoutineStore } from './routines/store.js'
export { AIELIA_IDENTITY } from './config-identity.js'
export { createRoutineFiles } from './routines/files.js'
export type { RoutineFiles } from './routines/files.js'
export { routineStepCards, stepsUsing, stepOutputText, ROUTINE_STEP_LABELS, stepChanges } from './routines/step-cards.js'
export type { StepCard, StepRefChoice } from './routines/step-cards.js'
export { routineOverview, usdText } from './routines/overview.js'
export { runHeadline, routineStatusLine, shortWhen } from './routines/history.js'
export { plainReason, readableRun, routineStepName } from './routines/reasons.js'
export type { RoutineOverview, RoutineRow } from './routines/overview.js'
export { createRoutineRunner } from './routines/runner.js'
export { EMAIL_ME_SUBJECT, EMAIL_ME_BODY } from './routines/email-me.js'
export type { EmailMeStatus } from './routines/email-me.js'
export type { RoutineRunner, RoutineRunnerPorts, RoutineApproval, RoutineTickResult, RoutineRunAnswer, RoutineTestOptions } from './routines/runner.js'
export { ROUTINE_INTENTS, readRoutineIntent } from './routines/intent.js'
export type { RoutineIntent } from './routines/intent.js'
export { routineContextSource, renderRoutineContext, buildRoutineAssistantOptions } from './routines/context.js'
export type { RoutineContextPort } from './routines/context.js'
export { routineChangeBatch, redoRoutineChange, askRoutineOperations, describeRoutineChange } from './routines/changes.js'
export { ROUTINE_STARTERS, startRoutine } from './routines/starters.js'
export type { RoutineStarter } from './routines/starters.js'
export type { RoutineChangePort } from './routines/changes.js'
export { runRoutineChatTurn, acceptRoutineProposal, undoRoutineChange, latestRoutineChange } from './routines/chat.js'
export type { RoutineChatPort, RoutineChatTurn, RoutinePending, RoutineProposal } from './routines/chat.js'
export { groupConversationsByDay, type Conversation } from '@buildaharness/runtime'
export { composeAttachedMessage, parseAttachedMessage, quotableRequest, fitAttachment, ATTACHMENT_MAX_CHARS, ATTACHMENT_MAX_PICTURES, LONG_FILE_MAX_CHARS, isLongAttachment, attachedDocumentRefs, type AttachedFile, type AttachedPicture } from './attachments.js'
export { ACCEPTED_PICTURE_TYPES, modelAcceptsImages, PictureStore, withAttachedImages } from './attached-images.js'
export { DocumentStore, withAttachedDocuments, inlineDocuments, keepLongFiles } from './attached-documents.js'
export { shownExternal, memoryFsBackend, offeredTools, type ExternalServer, type ExternalTool, type ExternalToolsContext } from './external-tools.js'
export { localDateTime } from '@buildaharness/runtime'
export { webSearchPatch, checkWebSearch, type WebSearchCheck } from './web-setup.js'
export { stripActionRecord } from './action-record.js'
export { memoryDocumentMarkdown } from './memory-document.js'
export { routineDocumentMarkdown } from './routines/document.js'
export { parseConversationImport, parseMemoryImport, IMPORT_LIMITS, type MemoryImport, type ImportedMessage } from './import-files.js'

// What a message-level approval lists, worded once for both surfaces.
export { describePlannedActions, approvalReasonWithPlan, readPlannedActions, type PlannedAction, type PlannedActionsView } from './planned-actions.js'
export { PackageMemoryService, MEMORY_ENGINES, MIGRATED_KEY, type MemoryEngine } from './package-memory.js'
export { localizedLayers } from './layer-switch-table.js'
