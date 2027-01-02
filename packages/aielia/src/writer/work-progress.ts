/**
 * What Write tells the writer while a model call runs in the background: a short checklist for the kind of job, and the sentence for
 * the stage it is at. Pure, so the browser and desktop builds render the same words. The stages are the real boundaries of the work;
 * nothing here cycles on a timer.
 */

// The checklist, running time and newest results are the shared part (runtime, parts/work-progress); the words here are Write's.
import { messages } from '@buildaharness/runtime/i18n'
import type { ResultLine, ResultTone, WorkPlan } from '@buildaharness/runtime'

export { changedRange, litRange, checklistAt, stageSentence, elapsedText, recentResults, type WorkPlan, type StepState, type ChecklistItem, type ResultLine, type ResultTone } from '@buildaharness/runtime'

export type WorkKind =
  | 'edit' | 'draft' | 'suggest' | 'answer' | 'verify' | 'check'
  /** Any change to the article that saves the text first and reloads it after; the middle step is the action's own label. */
  | 'change'
  | 'resolve' | 'files' | 'publish' | 'prepare' | 'style' | 'import' | 'page'
  | 'other'

const english = {
  stepSavingYourText: 'Saving your text',
  stepNotingWhatYouSaid: 'Noting what you said',
  stepSavingAVersionToGoBackTo: 'Saving a version to go back to',
  stepAskingForTheEdit: 'Asking for the edit',
  stepApplyingTheChanges: 'Applying the changes',
  stepWritingTheFirstDraft: 'Writing the first draft',
  stepPuttingItInTheArticle: 'Putting it in the article',
  stepFindingChangesToSuggest: 'Finding changes to suggest',
  stepReadingYourArticle: 'Reading your article',
  stepWritingTheAnswer: 'Writing the answer',
  stepFindingTheClaimsToCheck: 'Finding the claims to check',
  stepLookingThingsUp: 'Looking things up',
  stepWritingUpWhatIFound: 'Writing up what I found',
  stepFindingTheFactualClaims: 'Finding the factual claims',
  stepSummingUpWhatIFound: 'Summing up what I found',
  stepWorkingThroughTheIssues: 'Working through the issues',
  stepUpdatingTheArticle: 'Updating the article',
  stepReadingTheFiles: 'Reading the files',
  stepFindingTheClaimsTheyBearOn: 'Finding the claims they bear on',
  stepRecheckingTheSources: 'Rechecking the sources',
  stepFreezingTheSnapshot: 'Freezing the snapshot',
  stepDraftingTheStyleSheet: 'Drafting the style sheet',
  stepLookingForLinksBetweenSections: 'Looking for links between sections',
  stepReadingTheStyleFromTheText: 'Reading the style from the text',
  stepReadingTheFile: 'Reading the file',
  stepSettingUpTheArticle: 'Setting up the article',
  stepFetchingThePage: 'Fetching the page',
  stepMakingTheChange: 'Making the change',
  outcomeSupported: 'Backed',
  outcomePartlySupported: 'Partly backed',
  outcomeContradicted: 'Contradicted',
  outcomeNotSupported: 'Not backed',
  outcomeNoSourceFound: 'No source found',
  outcomeCannotSearch: 'Could not search',
  outcomeSearchFailed: 'Search failed',
  outcomeCouldNotCheck: 'Could not check',
  outcomeChecked: 'Checked',
}
const t = messages('aielia.work-progress', english)

const plans = (): Record<WorkKind, readonly string[]> => ({
  edit: [t('stepSavingYourText'), t('stepNotingWhatYouSaid'), t('stepSavingAVersionToGoBackTo'), t('stepAskingForTheEdit'), t('stepApplyingTheChanges')],
  draft: [t('stepSavingYourText'), t('stepNotingWhatYouSaid'), t('stepSavingAVersionToGoBackTo'), t('stepWritingTheFirstDraft'), t('stepPuttingItInTheArticle')],
  suggest: [t('stepSavingYourText'), t('stepNotingWhatYouSaid'), t('stepFindingChangesToSuggest')],
  answer: [t('stepReadingYourArticle'), t('stepWritingTheAnswer')],
  verify: [t('stepSavingYourText'), t('stepFindingTheClaimsToCheck'), t('stepLookingThingsUp'), t('stepWritingUpWhatIFound')],
  check: [t('stepFindingTheFactualClaims'), t('stepSummingUpWhatIFound')],
  change: [],
  resolve: [t('stepSavingYourText'), t('stepWorkingThroughTheIssues'), t('stepUpdatingTheArticle')],
  files: [t('stepSavingYourText'), t('stepReadingTheFiles'), t('stepFindingTheClaimsTheyBearOn'), t('stepUpdatingTheArticle')],
  publish: [t('stepSavingYourText'), t('stepRecheckingTheSources'), t('stepFreezingTheSnapshot')],
  prepare: [t('stepSavingYourText'), t('stepDraftingTheStyleSheet'), t('stepLookingForLinksBetweenSections')],
  style: [t('stepSavingYourText'), t('stepReadingTheStyleFromTheText')],
  import: [t('stepReadingTheFile'), t('stepSettingUpTheArticle'), t('stepDraftingTheStyleSheet'), t('stepLookingForLinksBetweenSections')],
  page: [t('stepFetchingThePage'), t('stepSettingUpTheArticle'), t('stepDraftingTheStyleSheet'), t('stepLookingForLinksBetweenSections')],
  other: [],
})

/** The checklist for a kind of job; empty when the job is too short to need one. A 'change' is named by the action's own `label`. */
export function workPlan(kind: WorkKind, label?: string): WorkPlan {
  if (kind === 'change') return { steps: [t('stepSavingYourText'), label?.trim() || t('stepMakingTheChange'), t('stepUpdatingTheArticle')] }
  return { steps: plans()[kind] }
}

const OUTCOME_WORDS: Record<string, { word: string; tone: ResultTone }> = {
  supported: { get word() { return t('outcomeSupported') }, tone: 'good' },
  partly_supported: { get word() { return t('outcomePartlySupported') }, tone: 'warn' },
  contradicted: { get word() { return t('outcomeContradicted') }, tone: 'bad' },
  not_supported: { get word() { return t('outcomeNotSupported') }, tone: 'warn' },
  no_source_found: { get word() { return t('outcomeNoSourceFound') }, tone: 'warn' },
  cannot_search: { get word() { return t('outcomeCannotSearch') }, tone: 'warn' },
  search_failed: { get word() { return t('outcomeSearchFailed') }, tone: 'bad' },
  could_not_check: { get word() { return t('outcomeCouldNotCheck') }, tone: 'warn' },
}

/** The line for one checked claim: what came of it, then the claim cut to `max` characters. */
export function claimResultLine(outcome: string, quote: string, max = 70): ResultLine {
  const o = OUTCOME_WORDS[outcome] ?? { word: t('outcomeChecked'), tone: 'warn' as const }
  const q = quote.replace(/\s+/g, ' ').trim()
  return { text: `${o.word}: ${q.length > max ? `${q.slice(0, max - 1)}…` : q}`, tone: o.tone }
}
