/**
 * Loads personal-assistant's own lexical pattern data (packages/aielia/src/lexical/
 * patterns/*.json) — the canonical, language-keyed source for this application's own checks
 * (fact extraction, risk classification, injection detection, enumeration, task-cancel matching,
 * ...). Distinct from packages/harness/src/lexical/patterns.ts (harness-core primitives, used by
 * packages/harness's own contradiction-detection nodes) — personal-assistant is one application
 * built on buildaharness, not a place for harness-core infrastructure to live, so these two
 * pattern sources stay separate even though they follow the same shape.
 *
 * Only "en" exists today; adding another language is a pure data addition to the JSON files, not
 * a code change here — every `get*Patterns()` below already returns one compiled pattern per
 * language present in the JSON, and `testAny` (see script-utils re-export) checks all of them.
 */
import factMarkersData from './patterns/fact-markers.json'
import riskPatternsData from './patterns/risk-patterns.json'
import injectionPatternsData from './patterns/injection-patterns.json'
import codingFactMarkersData from './patterns/coding-fact-markers.json'
import enumerationMarkersData from './patterns/enumeration-markers.json'
import taskCancelMarkersData from './patterns/task-cancel-markers.json'
import planModeMarkersData from './patterns/plan-mode-markers.json'
import batchListMarkersData from './patterns/batch-list-markers.json'
import toolYieldMarkersData from './patterns/tool-yield-markers.json'
import templateKeywordsData from './patterns/template-keywords.json'
import { compileField, compileJoinedSource, compileSourceLists, compileStringLists, mergeKeywordTables, mergeWordSets, splitOnAny, testAny } from '@buildaharness/runtime'
import type { CompiledPattern, PatternSource } from '@buildaharness/runtime'

// Compiling a language-keyed table, testing it and splitting on it are the runtime parts `pattern_tables` (the compile functions, testAny, splitOnAny);
// what stays here is the data's shape (the JSON files' types) and one getter per family.
export { testAny, splitOnAny }

interface FactMarkersPerLang {
  factMarkers: string
  healthOrDietaryMarkers: string
  durableNameOrPreferenceMarkers: string
  nonClaimMarkers: string
  clauseBoundary: string
}

interface FactMarkersJson {
  [lang: string]: FactMarkersPerLang
}

export interface FactMarkerPatterns {
  factMarkers: RegExp[]
  healthOrDietaryMarkers: RegExp[]
  durableNameOrPreferenceMarkers: RegExp[]
  nonClaimMarkers: RegExp[]
  clauseBoundary: RegExp[]
}

function compileAcrossLanguages(data: FactMarkersJson): FactMarkerPatterns {
  return {
    factMarkers: compileField(data, 'factMarkers'),
    healthOrDietaryMarkers: compileField(data, 'healthOrDietaryMarkers'),
    durableNameOrPreferenceMarkers: compileField(data, 'durableNameOrPreferenceMarkers'),
    nonClaimMarkers: compileField(data, 'nonClaimMarkers'),
    clauseBoundary: compileField(data, 'clauseBoundary'),
  }
}

const factMarkerPatterns = compileAcrossLanguages(factMarkersData as FactMarkersJson)

/** Matches fact-extraction.ts's FACT_MARKERS/HEALTH_OR_DIETARY_MARKERS/etc. — one compiled pattern per language. */
export function getFactMarkerPatterns(): FactMarkerPatterns {
  return factMarkerPatterns
}

// ─── risk-classifier.ts's patterns ──────────────────────────────────────────────────────────

export type CompiledRiskPattern = CompiledPattern

type RiskPatternSource = PatternSource

interface RiskPatternsPerLang {
  highRiskPatterns: RiskPatternSource[]
  mediumRiskPatterns: RiskPatternSource[]
  reminderPattern: RiskPatternSource
  reminderRecallQuestion: string
  bulkReminderReason: string
  pastTenseQuestion: string
  firstPersonPastNarrative: string
  reportedThirdPartySpeech: string
  riskClauseBoundary: string
}

interface RiskPatternsJson {
  [lang: string]: RiskPatternsPerLang
}

export interface RiskPatterns {
  highRiskPatterns: CompiledRiskPattern[]
  mediumRiskPatterns: CompiledRiskPattern[]
  reminderPattern: CompiledRiskPattern
  reminderRecallQuestion: RegExp[]
  bulkReminderReason: string
  pastTenseQuestion: RegExp[]
  firstPersonPastNarrative: RegExp[]
  reportedThirdPartySpeech: RegExp[]
  riskClauseBoundary: RegExp[]
}

function compileRiskPatternsAcrossLanguages(data: RiskPatternsJson): RiskPatterns {
  if (!Object.values(data)[0]) throw new Error('risk-patterns.json has no languages defined')
  return {
    highRiskPatterns: compileSourceLists(data, 'highRiskPatterns'),
    mediumRiskPatterns: compileSourceLists(data, 'mediumRiskPatterns'),
    // Reason text stays whichever language declared it first (today: "en"): the assistant's own output is not translated, only its ability to understand non-English input.
    reminderPattern: compileJoinedSource(data, 'reminderPattern'),
    reminderRecallQuestion: compileField(data, 'reminderRecallQuestion'),
    bulkReminderReason: Object.values(data)[0]!.bulkReminderReason,
    pastTenseQuestion: compileField(data, 'pastTenseQuestion'),
    firstPersonPastNarrative: compileField(data, 'firstPersonPastNarrative'),
    reportedThirdPartySpeech: compileField(data, 'reportedThirdPartySpeech'),
    riskClauseBoundary: compileField(data, 'riskClauseBoundary'),
  }
}

const riskPatterns = compileRiskPatternsAcrossLanguages(riskPatternsData as RiskPatternsJson)

// Forward-looking, not inert (the internal plan Phase 4 step 1):
// risk-patterns.json's send-email/pay-or-buy/publish/cancel-subscription highRiskPatterns
// currently gate on this text alone because no corresponding tool exists yet for this assistant
// to call (there's no send_email/payments/social-posting tool the way write_file/run_shell_command
// exist). Per the "gate on the concrete tool call, not the free text" principle documented next to
// stagePendingAction in file-tools.ts, if any such tool is ever added it must get that same
// unconditional stagePendingAction-style gate on its own call arguments — these text patterns
// alone would not be sufficient once a real tool exists to invoke.
/** Matches risk-classifier.ts's HIGH_RISK_PATTERNS/MEDIUM_RISK_PATTERNS/REMINDER_PATTERN/etc. */
export function getRiskPatterns(): RiskPatterns {
  return riskPatterns
}

// ─── trust-tagging.ts's patterns ────────────────────────────────────────────────────────────

interface InjectionPatternsPerLang {
  injectionPatterns: RiskPatternSource[]
}

interface InjectionPatternsJson {
  [lang: string]: InjectionPatternsPerLang
}

const injectionPatterns: CompiledRiskPattern[] = compileSourceLists(injectionPatternsData as InjectionPatternsJson, 'injectionPatterns')

/** Matches trust-tagging.ts's INJECTION_PATTERNS. */
export function getInjectionPatterns(): CompiledRiskPattern[] {
  return injectionPatterns
}

// ─── contradiction-checker.ts's patterns ────────────────────────────────────────────────────

interface CodingFactMarkersPerLang {
  codingFactMarkers: string
}

interface CodingFactMarkersJson {
  [lang: string]: CodingFactMarkersPerLang
}

const codingFactMarkerPatterns: RegExp[] = compileField(codingFactMarkersData as CodingFactMarkersJson, 'codingFactMarkers')

/** Matches contradiction-checker.ts's CODING_FACT_MARKERS. */
export function getCodingFactMarkerPatterns(): RegExp[] {
  return codingFactMarkerPatterns
}

// ─── decomposition-classifier.ts's patterns ─────────────────────────────────────────────────

interface EnumerationMarkersPerLang {
  sequencingMarkers: string
  oneCommaListMarker: string
  twoCommaListMarker: string
  semicolonListMarker: string
  numberedListItem: string
  factThenSingleReminder: string
  remindWord: string
}

interface EnumerationMarkersJson {
  [lang: string]: EnumerationMarkersPerLang
}

export interface EnumerationPatterns {
  sequencingMarkers: RegExp[]
  oneCommaListMarker: RegExp[]
  twoCommaListMarker: RegExp[]
  semicolonListMarker: RegExp[]
  numberedListItem: RegExp[]
  factThenSingleReminder: RegExp[]
  remindWord: RegExp[]
}

function compileEnumerationAcrossLanguages(data: EnumerationMarkersJson): EnumerationPatterns {
  return {
    sequencingMarkers: compileField(data, 'sequencingMarkers'),
    oneCommaListMarker: compileField(data, 'oneCommaListMarker'),
    twoCommaListMarker: compileField(data, 'twoCommaListMarker'),
    semicolonListMarker: compileField(data, 'semicolonListMarker'),
    numberedListItem: compileField(data, 'numberedListItem', 'g'),
    factThenSingleReminder: compileField(data, 'factThenSingleReminder'),
    remindWord: compileField(data, 'remindWord', 'gi'),
  }
}

const enumerationPatterns = compileEnumerationAcrossLanguages(enumerationMarkersData as EnumerationMarkersJson)

/** Matches decomposition-classifier.ts's SEQUENCING_MARKERS/ONE_COMMA_LIST_MARKER/etc. */
export function getEnumerationPatterns(): EnumerationPatterns {
  return enumerationPatterns
}

// ─── plan-store.ts's patterns ────────────────────────────────────────────────────────────────

interface TaskCancelMarkersPerLang {
  taskCancelVerbs: string
  taskReferenceMarker: string
  cancelMatchStopwords: string[]
}

interface TaskCancelMarkersJson {
  [lang: string]: TaskCancelMarkersPerLang
}

export interface TaskCancelPatterns {
  taskCancelVerbs: RegExp[]
  taskReferenceMarker: RegExp[]
  cancelMatchStopwords: ReadonlySet<string>
}

function compileTaskCancelAcrossLanguages(data: TaskCancelMarkersJson): TaskCancelPatterns {
  return { taskCancelVerbs: compileField(data, 'taskCancelVerbs'), taskReferenceMarker: compileField(data, 'taskReferenceMarker'), cancelMatchStopwords: mergeWordSets(data, 'cancelMatchStopwords') }
}

const taskCancelPatterns = compileTaskCancelAcrossLanguages(taskCancelMarkersData as TaskCancelMarkersJson)

/** Matches plan-store.ts's TASK_CANCEL_VERBS/TASK_REFERENCE_MARKER/CANCEL_MATCH_STOPWORDS. */
export function getTaskCancelPatterns(): TaskCancelPatterns {
  return taskCancelPatterns
}

// ─── plan-drafting-service.ts's patterns ────────────────────────────────────────────────────

interface PlanModeMarkersPerLang {
  cancelVerbs: string
  planningReferenceMarker: string
}

interface PlanModeMarkersJson {
  [lang: string]: PlanModeMarkersPerLang
}

export interface PlanModeCancelPatterns {
  cancelVerbs: RegExp[]
  planningReferenceMarker: RegExp[]
}

function compilePlanModeAcrossLanguages(data: PlanModeMarkersJson): PlanModeCancelPatterns {
  return { cancelVerbs: compileField(data, 'cancelVerbs'), planningReferenceMarker: compileField(data, 'planningReferenceMarker') }
}

const planModeCancelPatterns = compilePlanModeAcrossLanguages(planModeMarkersData as PlanModeMarkersJson)

/** Matches plan-drafting-service.ts's exit-phrase detection ("cancel plan"/"abort planning"/...) — both a cancel-shaped verb AND an explicit reference to planning/drafting must match, same both-markers-required discipline getTaskCancelPatterns uses, so an unrelated "cancel my flight" said mid-draft doesn't spuriously exit plan mode. */
export function getPlanModeCancelPatterns(): PlanModeCancelPatterns {
  return planModeCancelPatterns
}

// ─── batch-list-detector.ts's patterns ──────────────────────────────────────────────────────

interface BatchListMarkersPerLang {
  connectorWords: string[]
}

interface BatchListMarkersJson {
  [lang: string]: BatchListMarkersPerLang
}

const connectorWords: ReadonlySet<string> = mergeWordSets(batchListMarkersData as BatchListMarkersJson, 'connectorWords')

/** Matches batch-list-detector.ts's CONNECTOR_WORDS. */
export function getConnectorWords(): ReadonlySet<string> {
  return connectorWords
}

// ─── tool-yield-classifier.ts's patterns ────────────────────────────────────────────────────

interface ToolYieldMarkersPerLang {
  deadEndMarkers: string[]
}

interface ToolYieldMarkersJson {
  [lang: string]: ToolYieldMarkersPerLang
}

const deadEndMarkers: RegExp[] = compileStringLists(toolYieldMarkersData as ToolYieldMarkersJson, 'deadEndMarkers')

/** Matches tool-yield-classifier.ts's DEAD_END_MARKERS. */
export function getDeadEndMarkers(): RegExp[] {
  return deadEndMarkers
}

// ─── plan-templates/index.ts's patterns ─────────────────────────────────────────────────────

interface TemplateKeywordsJson {
  [lang: string]: Record<string, string[]>
}

// pickTemplateForTask/matchTemplateIfConfident's tie-breaking depends on key insertion order from the first language.
const templateKeywords = mergeKeywordTables(templateKeywordsData as TemplateKeywordsJson)

/** Matches plan-templates/index.ts's TEMPLATE_KEYWORDS. */
export function getTemplateKeywords(): Record<string, string[]> {
  return templateKeywords
}
