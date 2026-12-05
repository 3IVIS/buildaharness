import type { NextStepSuggestion } from './next-step-proposer.js'
import { AI_PROVENANCE_COMMENT } from './terms-text.js'
import {
  formatStatus as formatStatusWith, formatMemoryPendingOutcome as formatPendingOutcome, formatMemorySummary as formatSummary, formatMemoryHistory as formatHistory,
  formatMemoryArchive as formatArchive, formatMemoryInjection as formatInjection, formatMemoryStatus as formatStatusOfMemory, memoryStatusChecks as statusChecks,
  formatMemoryExport as formatExport, formatTranscriptSearchResults as formatSearch, formatNextSteps as formatSteps, formatGoalGraphState as formatGoalState,
  formatUndoLogListing as formatUndoListing, formatTranscriptMarkdown as formatTranscript, defaultExportFilename as exportFilename,
  defaultMemoryExportFilename as memoryExportFilename, formatCostSummary as formatCost, formatDoctorReport as formatDoctor,
  type ChatMessage, type CostSummaryInfo as SharedCostSummaryInfo, type DoctorCheck as SharedDoctorCheck,
} from '@buildaharness/runtime'
import type { AssistantConfig } from './config.js'
import { formatConfigListing } from './cli-config.js'
import type { MemorySummary, MemoryExport, TranscriptSearchHit, MemoryPendingOutcome } from './assistant.js'
import type { AuditEntry, MemoryStatus, MemoryInjection } from './memory-service.js'
import type { GoalGraphState } from './goal-graph-service.js'
import type { UndoLogEntry } from './action-snapshot.js'
import type { UserFact } from './fact-extraction.js'

/**
 * Formatting/logic backing cli.ts's session-level commands (/status, /export, /memory, /cost, /doctor). The formatters are the shared
 * `session_formatters` part (@buildaharness/runtime); this file only types them with Aielia's records and supplies Aielia's own text
 * (the configuration listing, the AI provenance comment).
 */

export interface StatusInfo {
  config: AssistantConfig
  overriddenKeys: ReadonlySet<keyof AssistantConfig>
  transcriptLength: number
  planActive: boolean
  /** Real filesystem effects still on record as revertible (see action-snapshot.ts) — omitted entirely when no workspace is configured (fileTools/shellTools both absent), same "don't imply a capability that isn't there" rule the banner's capability list already follows. */
  undoLogEntries?: UndoLogEntry[]
  /** Pre-formatted by spend-cap.ts's formatSpendCapStatus — undefined when no ceiling is configured, in which case the line is omitted entirely. */
  spendCapLine?: string
}

/** Reuses formatConfigListing for the config half rather than re-formatting the same fields a second way. */
export function formatStatus(info: StatusInfo): string {
  const { config, overriddenKeys, ...rest } = info
  return formatStatusWith({ ...rest, configListing: formatConfigListing(config, overriddenKeys) })
}

export const formatMemoryPendingOutcome: (action: 'confirmed' | 'rejected' | 'forgotten', outcome: MemoryPendingOutcome) => string = formatPendingOutcome
export const formatMemorySummary: (summary: MemorySummary) => string = formatSummary
/** `/memory history` — one line per audit entry. */
export const formatMemoryHistory: (entries: AuditEntry[]) => string = formatHistory
/** `/memory archive` — facts a newer keyed statement replaced. */
export const formatMemoryArchive: (facts: UserFact[], restorableCount?: number) => string = formatArchive
export const formatMemoryInjection: (injection: MemoryInjection | undefined) => string = formatInjection
export const formatMemoryStatus: (status: MemoryStatus) => string = formatStatusOfMemory
export const memoryStatusChecks: (status: MemoryStatus) => DoctorCheck[] = statusChecks
export const formatMemoryExport: (data: MemoryExport) => string = formatExport
export const formatSearchResults: (hits: TranscriptSearchHit[], query: string) => string = formatSearch
export const formatNextSteps: (steps: NextStepSuggestion[]) => string = formatSteps
export const formatGoalGraphState: (state: GoalGraphState) => string = formatGoalState
export const formatUndoLogListing: (entries: UndoLogEntry[]) => string = formatUndoListing

/** Renders a transcript as markdown for /export — "You:"/"Assistant:" turns, oldest first. */
export function formatTranscriptMarkdown(transcript: ChatMessage[]): string {
  return formatTranscript(transcript, AI_PROVENANCE_COMMENT)
}

export const defaultExportFilename: (now?: Date) => string = exportFilename
export const defaultMemoryExportFilename: (now?: Date) => string = memoryExportFilename
export type CostSummaryInfo = SharedCostSummaryInfo
export const formatCostSummary: (info: CostSummaryInfo) => string = formatCost
export type DoctorCheck = SharedDoctorCheck
export const formatDoctorReport: (checks: DoctorCheck[]) => string = formatDoctor
