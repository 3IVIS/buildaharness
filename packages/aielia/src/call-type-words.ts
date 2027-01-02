import { messages } from '@buildaharness/runtime/i18n'

/** The names of the kinds of model call, as a spend breakdown shows them. The English name is the stored one. */
const english = {
  findingClaims: 'Finding claims',
  checkingClaimsAgainstSources: 'Checking claims against sources',
  checkingTheArticleAgainstItselfAndItsSources: 'Checking the article against itself and its sources',
  lookingThingsUpInARepository: 'Looking things up in a repository',
  drawingAStyleSheetFromTheText: 'Drawing a style sheet from the text',
  judgingWhatAnEditAffects: 'Judging what an edit affects',
  judgingAChangedSource: 'Judging a changed source',
  placingANewSource: 'Placing a new source',
  findingLinksBetweenSections: 'Finding links between sections',
  writingADraft: 'Writing a draft',
  suggestingEdits: 'Suggesting edits',
  reworkingTheOutline: 'Reworking the outline',
  sortingNewThreads: 'Sorting new threads',
  summarisingMail: 'Summarising mail',
  readingWhatAMessageAsksFor: 'Reading what a message asks for',
  learningHowYouWrite: 'Learning how you write',
  draftingAReply: 'Drafting a reply',
  proposingFilingRules: 'Proposing filing rules',
  matchingMailToFilingRules: 'Matching mail to filing rules',
  mailChat: 'Mail chat',
  checkingForSpam: 'Checking for spam',
  sortingSenders: 'Sorting senders',
  suggestingFolders: 'Suggesting folders',
  readingFolderNames: 'Reading folder names',
  questionsAboutYourMail: 'Questions about your mail',
  rememberingDecisionsAndConstraints: 'Remembering decisions and constraints',
  changingThePlan: 'Changing the plan',
  draftingTasks: 'Drafting tasks',
  reviewingThePlan: 'Reviewing the plan',
  chat: 'Chat',
  readingAMessage: 'Reading a message',
  answering: 'Answering',
}
const t = messages('aielia.call-types', english)

export function callTypeWords(label: string): string {
  const key = (Object.keys(english) as (keyof typeof english)[]).find((k) => english[k] === label)
  return key ? t(key) : label
}
