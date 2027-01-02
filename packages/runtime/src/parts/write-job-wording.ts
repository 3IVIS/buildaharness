// What the Write chat says and decides around a job, as pure functions: the lines after a job ends, the usage a request took, the conversation handed
// to the model, the wording of an edit, a draft, a suggestion, a check, a verification and a publish. The screen runs the jobs and draws the lines;
// every sentence and every decision here is testable without it. Lines that need the app's own diff wording take it as an argument.

import { RATE_LIMITED_MARK } from '../model-error'
import { storageProblem } from '../storage-problem'
import { messages } from '../i18n'

const english = {
  jobDone: '{job}: done.',
  stopLate: 'Stop came while the last step was already running, so it finished. If you did not want its result, the version saved before it is in History.',
  jobStopped: '{job}: stopped. What was done before that stays; nothing after it ran.',
  jobFailed: '{job} did not finish: {reason}',
  editing: 'Editing',
  askingEdits: 'Asking for edits',
  thinking: 'Thinking',
  pagesUnread: { one: 'I could not read {pages}, so the change does not follow it.', other: 'I could not read {pages}, so the change does not follow them.' },
  rewrote: 'Rewrote the article.',
  undoHistory: 'Undo from History.',
  wroteNamed: 'Wrote the first draft and named the article “{name}”.',
  wrote: 'Wrote the first draft.',
  rewriteFailed: 'I could not rewrite the article',
  draftFailed: 'I could not write the draft',
  articleUnchanged: 'The article is unchanged.',
  outlineAndText: { one: 'Reworked the outline and made {count} text change.', other: 'Reworked the outline and made {count} text changes.' },
  outlineNotText: 'Reworked the outline, but I could not make the text changes.',
  outlineNoText: 'Reworked the outline; the text needed no change.',
  textNoOutline: { one: 'Made {count} text change; the outline needed no change.', other: 'Made {count} text changes; the outline needed no change.' },
  editFailed: 'I could not make that edit',
  nothingToChange: 'Nothing to change for that.',
  outlineUnchanged: 'The outline is unchanged.',
  madeSome: { one: 'Made {count} change ({skipped} did not fit).', other: 'Made {count} changes ({skipped} did not fit).' },
  made: { one: 'Made {count} change.', other: 'Made {count} changes.' },
  reworked: 'Reworked the outline.',
  noEdits: 'I could not turn that into edits.',
  addedSuggestions: { one: 'Added {count} suggestion. Review it in Issues.', other: 'Added {count} suggestions. Review them in Issues.' },
  draftedStyle: 'drafted the style sheet ({fields})',
  styleUnread: 'could not read a style from the text ({reason})',
  styleKept: 'left the style sheet as it is, since it is already filled in',
  styleNothing: 'found nothing to add to the style sheet',
  linksFailedWhy: 'the search for links could not run ({reason})',
  linksFailed: 'the search for links could not run',
  linksFound: { one: 'found {count} possible link between sections to confirm', other: 'found {count} possible links between sections to confirm' },
  linksNoneNew: { one: 'found no new links between sections ({count} already is listed in the Links tab)', other: 'found no new links between sections ({count} already are listed in the Links tab)' },
  linksNone: 'found no links between sections',
  checkKey: 'Check your key and the model in Settings, or pick another model next to the chat, then try again.',
  editOff: 'Edit anything that is off.',
  contradicted: 'Contradicted',
  noSourceFound: 'No source found',
  searchFailed: 'Search failed',
  couldNotCheck: 'Could not check',
  pagesKept: 'Pages that were found are kept as suggested sources under the text: confirm the ones that are right.',
  stoppedEarly: { one: 'Stopped early: {count} claim was checked', other: 'Stopped early: {count} claims were checked' },
  leftForRun: { one: 'and {count} is left for another run.', other: 'and {count} are left for another run.' },
  checkNotRun: 'The check could not run, so nothing was marked as checked.',
  foundClaims: { one: 'I found {count} factual claim: {supported} supported, {unsourced} without a checked source, {rest} to look at.', other: 'I found {count} factual claims: {supported} supported, {unsourced} without a checked source, {rest} to look at.' },
  flaggedSections: { one: '{count} other section may need a look because of what changed.', other: '{count} other sections may need a look because of what changed.' },
  detailsInIssues: 'Details are in Issues.',
  published: 'Published as a frozen snapshot.',
  stillOpen: { one: '{count} item was still open; it is recorded with it.', other: '{count} items were still open; they are recorded with it.' },
  sourcesChanged: { one: '{count} web source has changed since you read it', other: '{count} web sources have changed since you read them' },
  sourcesUnreachable: '{count} could not be reached',
  filesChanged: { one: '{count} file from the folder has changed', other: '{count} files from the folder have changed' },
  filesMissing: '{count} could not be found',
  frozenCopy: 'A frozen copy of this version is in History.',
  noClaimAffected: 'No claim looks affected.',
  claimsAffected: { one: '{count} claim may be affected.', other: '{count} claims may be affected.' },
  sameAsStored: 'the same as the stored copy.',
  changedWord: 'changed.',
  useNewText: 'Use the new text from the source row when you are ready.',
  storedWord: 'stored.',
  unreadable: '{name}: could not be read ({reason}).',
  emptyPdf: '{name}: has no text I can read (a scanned PDF is a picture of text).',
  emptyFile: '{name}: has no text I can read.',
  unsupported: '{name}: only text, code, PDF and Word (.docx) files can be read.',
  filesStored: { one: 'I stored it and looked for the claims it bears on. Click in the text to see and confirm them under it.', other: 'I stored them and looked for the claims they bear on. Click in the text to see and confirm them under it.' },
  pathNotRead: '{path} could not be read. Choose the folder again if it moved.',
  pathOnlyText: '{path}: only text and code files can be read for now.',
  pathChanged: '{path} has changed since you read it.',
  alreadySource: '{path} is already a source and is unchanged.',
  pageStored: 'I read the page and stored its text.',
  pageSame: 'The page has not changed.',
  pageChanged: { one: 'The page has changed. {count} claim may be affected. Accept the new text to use it.', other: 'The page has changed. {count} claims may be affected. Accept the new text to use it.' },
  pageNotRead: 'The page could not be read.',
  placeFailed: 'Source stored. Finding where it belongs could not run.',
  placeNone: 'Source stored. I did not find a claim it bears on.',
  placed: { one: 'Source stored. It may back {count} claim: click in the text to confirm.', other: 'Source stored. It may back {count} claims: click in the text to confirm.' },
  newArticle: 'New article',
  working: 'Working…',
  and: 'and',
  seeSources: '{found}: see Sources.',
  seeTheSources: '{found} since you read them: see the sources.',
  iDid: 'I {first} and {second}.',
}
const t = messages('runtime.write-wording', english)

// ---- the end of a job

export interface JobEndInput {
  status: 'done' | 'stopped' | string
  label: string
  doneNote: string
  /** False for a job that has nothing to say when it is done (a typed message already opened the exchange). */
  saysDone: boolean
  /** True when nothing else was said in the chat since the job began. */
  quiet: boolean
  stopRequested?: boolean
  error?: unknown
}

/** What the chat says when a job ends, and whether the page should show the article as it is now (a stopped job may have changed it). */
export function jobEndLines(r: JobEndInput): { lines: string[]; reload: boolean } {
  if (r.status === 'done') {
    const lines: string[] = []
    if (r.quiet && r.saysDone) lines.push(`${t('jobDone', { job: r.label })}${r.doneNote}`)
    // Stop came while the last step was already running (a model call cannot be taken back), so the work finished: say so, so it does not look ignored.
    if (r.stopRequested) lines.push(t('stopLate'))
    return { lines, reload: false }
  }
  if (r.status === 'stopped') return { lines: [t('jobStopped', { job: r.label })], reload: true }
  return { lines: [t('jobFailed', { job: r.label, reason: storageProblem(r.error) ?? (r.error instanceof Error ? r.error.message : String(r.error)) })], reload: false }
}

export interface JobSpendSnapshot { usd: number; inputTokens: number; outputTokens: number; calls: number; cachedTokens?: number; estimatedInputTokens?: number }

/** What one request used: the spend after it minus the spend before it. */
export function spendDelta(before: JobSpendSnapshot, after: JobSpendSnapshot): { usd: number; inputTokens: number; outputTokens: number; calls: number; cachedTokens: number | undefined; estimatedInputTokens: number } {
  return {
    usd: after.usd - before.usd,
    inputTokens: after.inputTokens - before.inputTokens,
    outputTokens: after.outputTokens - before.outputTokens,
    calls: after.calls - before.calls,
    cachedTokens: after.cachedTokens === undefined ? undefined : after.cachedTokens - (before.cachedTokens ?? 0),
    estimatedInputTokens: (after.estimatedInputTokens ?? 0) - (before.estimatedInputTokens ?? 0),
  }
}

/** The usage line goes on the last reply of this request (the last assistant line after `mark`); no such line leaves the chat as it is. */
export function attachUsageToLastReply<L extends { id: number; from: string }>(chat: readonly L[], mark: number, usage: string): L[] {
  let i = -1
  chat.forEach((l, k) => { if (l.from === 'aielia' && l.id > mark) i = k })
  return i < 0 ? [...chat] : chat.map((l, k) => (k === i ? { ...l, usage } : l))
}

/** A job that held its lines shows them only if it called the model after all. */
export const shouldShowHeldLines = (mode: string | undefined, callsBefore: number, callsAfter: number): boolean => mode === 'held' && callsAfter > callsBefore

// ---- the conversation handed to the model

const strip = (text: string, open: string, close: string): string => text.split(open).join('').split(close).join('')

/** The talk so far for a model call (status lines left out, name marks taken off), and what Aielia last said. */
export function modelConversation<L extends { from: string; text: string; record?: boolean }>(chat: readonly L[], open: string, close: string): { history: { from: string; text: string }[]; lastReply: string | undefined } {
  const real = chat.filter((l) => !l.record)
  const history = real.map((l) => ({ from: l.from, text: strip(l.text, open, close) }))
  const last = [...chat].reverse().find((l) => l.from === 'aielia' && !l.record)
  return { history, lastReply: last ? strip(last.text, open, close) : undefined }
}

/** The index of the writer's last own message (not a status line), or -1. */
export function lastOwnMessageIndex(chat: readonly { from: string; record?: boolean }[]): number {
  let at = -1
  chat.forEach((l, i) => { if (l.from === 'you' && !l.record) at = i })
  return at
}

// ---- what a chat message asks for

export type ChatHow = 'edit' | 'suggest' | 'answer'
export type ChatScope = 'outline' | 'text' | 'both'

/** The kind of work a chat message becomes. */
export function chatWorkKind(how: ChatHow, drafting: boolean): 'draft' | 'edit' | 'suggest' | 'answer' {
  return how === 'edit' ? (drafting ? 'draft' : 'edit') : how === 'suggest' ? 'suggest' : 'answer'
}

export const chatWorkLabel = (how: ChatHow): string => (how === 'edit' ? t('editing') : how === 'suggest' ? t('askingEdits') : t('thinking'))

/** An edit that needs a written draft: nothing open, nothing written, or a rewrite; never when only the outline changes. */
export const needsDraft = (how: ChatHow, scope: ChatScope, hasArticle: boolean, hasText: boolean, rewriting: boolean): boolean => how === 'edit' && scope !== 'outline' && (!hasArticle || !hasText || rewriting)

/** The note added to a change when pages the writer pointed to could not be read. */
export function unreadPagesNote(failed: readonly { url: string; reason: string }[]): string {
  return failed.length === 0 ? '' : `\n\n${t('pagesUnread', { count: failed.length, pages: failed.map((f) => `${f.url} (${f.reason})`).join('; ') })}`
}

export const NO_BEARING_MESSAGE = 'Web search is not set up here, so I cannot look for sources online. It needs a Brave search key and a page proxy address, both in Settings under "Web pages and sources". Until then you can attach a repository in the chat pane, or add sources to the claims yourself.'

// ---- the wording of a result

const sectionLine = (changeText: string): string => (changeText ? `\n${changeText}` : '')

/** What Aielia says after writing a draft (or rewriting the article), or why it could not. */
export function draftResultText(d: { status: string; name?: string; reason?: string }, rewriting: boolean, changeText: string): string {
  if (d.status === 'drafted') return rewriting ? `${t('rewrote')}${sectionLine(changeText)}\n${t('undoHistory')}` : d.name ? t('wroteNamed', { name: d.name }) : t('wrote')
  const failed = rewriting ? t('rewriteFailed') : t('draftFailed')
  return `${failed}${d.reason ? `: ${d.reason}` : ''}. ${t('articleUnchanged')}`
}

export interface EditPart { status: string; reason?: string; applied?: readonly unknown[]; skipped?: number }

/** What Aielia says after an edit of the text or the outline (both in two steps when `second` is given); `*Change` is the app's wording of what moved. */
export function editResultText(args: { outline: boolean; first: EditPart; second?: EditPart; firstChange: string; bothChange: string }): string {
  const { outline, first: r, second } = args
  const undo = t('undoHistory')
  if (second) {
    const wrote = second.status === 'applied' ? (second.applied?.length ?? 0) : 0
    const outlineDone = r.status === 'applied'
    const head = outlineDone && wrote > 0 ? t('outlineAndText', { count: wrote })
      : outlineDone ? (second.status === 'failed' ? t('outlineNotText') : t('outlineNoText'))
      : wrote > 0 ? t('textNoOutline', { count: wrote })
      : second.status === 'failed' ? `${t('editFailed')}. ${t('articleUnchanged')}` : ''
    return head ? `${head}${sectionLine(args.bothChange)}\n${undo}` : t('nothingToChange')
  }
  if (r.status === 'failed') return `${t('editFailed')}${r.reason ? `: ${r.reason}` : ''}. ${outline ? t('outlineUnchanged') : t('articleUnchanged')}`
  if (r.status === 'nothing') return t('nothingToChange')
  if (r.applied) return `${(r.skipped ?? 0) > 0 ? t('madeSome', { count: r.applied.length, skipped: r.skipped! }) : t('made', { count: r.applied.length })}${sectionLine(args.firstChange)}\n${undo}`
  return `${t('reworked')}${sectionLine(args.firstChange)}\n${undo}`
}

/** What Aielia says after turning a request into suggestions. */
export function suggestResultText(failed: boolean, added: number): string {
  if (failed) return t('noEdits')
  if (added === 0) return t('nothingToChange')
  return t('addedSuggestions', { count: added })
}

/** The note added when what the writer said was not recorded in the article's notes. */
export const NOT_RECORDED_TAIL = '\n\nAny comments or corrections in your message were not added to the article\'s notes.'

// ---- style, links, check, verification

/** The one sentence about filling in the style sheet and the links from the text. */
export function prepareSummary(args: { filled: readonly string[]; styleReason?: string; hadBrief: boolean; linksStatus: string; linksReason?: string; linksAdded: number; hadLinks: number }): string {
  const s = args.filled.length > 0 ? t('draftedStyle', { fields: args.filled.join(', ') }) : args.styleReason ? t('styleUnread', { reason: args.styleReason }) : args.hadBrief ? t('styleKept') : t('styleNothing')
  const l = args.linksStatus === 'failed' ? (args.linksReason ? t('linksFailedWhy', { reason: args.linksReason }) : t('linksFailed'))
    : args.linksAdded > 0 ? t('linksFound', { count: args.linksAdded })
    : args.hadLinks > 0 ? t('linksNoneNew', { count: args.hadLinks })
    : t('linksNone')
  const failed = Boolean(args.styleReason) || args.linksStatus === 'failed'
  if (failed && `${args.styleReason}${args.linksReason}`.includes(RATE_LIMITED_MARK)) return t('iDid', { first: s, second: l })
  return `${t('iDid', { first: s, second: l })} ${failed ? t('checkKey') : t('editOff')}`
}

const outcomeLabels = (): Record<string, string> => ({ contradicted: t('contradicted'), no_source_found: t('noSourceFound'), search_failed: t('searchFailed') })

/** The lines of a verification report: the summary, up to 12 problems, the sources line and the note about suggested sources. */
export function verifyReportText(args: { entries: readonly { outcome: string; quote: string; reason?: string; found: readonly unknown[] }[]; summary: string; sourcesSummary: string }): string {
  const bad = ['no_source_found', 'contradicted', 'could_not_check', 'search_failed']
  const lines = args.entries.filter((e) => bad.includes(e.outcome)).slice(0, 12).map((e) => `• ${outcomeLabels()[e.outcome] ?? t('couldNotCheck')}: ${e.quote.slice(0, 100)}${e.outcome !== 'no_source_found' && e.reason ? ` (${e.reason.slice(0, 160)})` : ''}`)
  return [args.summary, ...lines, args.sourcesSummary, args.entries.some((e) => e.found.length > 0) ? t('pagesKept') : ''].filter(Boolean).join('\n')
}

/** The line before the report of a check that was stopped early. */
export const stoppedEarlyNote = (checked: number, leftOver: number): string =>
  `${t('stoppedEarly', { count: checked })} ${t('leftForRun', { count: leftOver })}\n`

/** What Aielia says after finding and checking the factual claims. `statuses` is the effective source status of each factual claim. */
export function checkResultText(args: { ran: boolean; statuses: readonly string[]; flagged: number }): string {
  if (!args.ran) return t('checkNotRun')
  const total = args.statuses.length
  const supported = args.statuses.filter((x) => x === 'supported').length
  const unsourced = args.statuses.filter((x) => x === 'none' || x === 'attached').length
  return [t('foundClaims', { count: total, supported, unsourced, rest: total - supported - unsourced }), ...(args.flagged > 0 ? [t('flaggedSections', { count: args.flagged })] : []), t('detailsInIssues')].join(' ')
}

/** The notice after publishing: what was still open, and what changed in the sources and the folder since they were read. */
export function publishNotice(args: { open: number; recheck?: SourcesReread; folder?: FolderReread }): string {
  return `${t('published')}${openAtThatMoment(args.open)}${rereadNotes(args.recheck, args.folder)}`
}

export interface SourcesReread { changed: number; unreachable: number }
export interface FolderReread { changed: number; missing: number }

const openAtThatMoment = (open: number): string => (open > 0 ? ` ${t('stillOpen', { count: open })}` : '')

/** What reading the sources and the folder again found, or nothing. */
function rereadNotes(recheck?: SourcesReread, folder?: FolderReread): string {
  const sources = recheck ? [
    ...(recheck.changed > 0 ? [t('sourcesChanged', { count: recheck.changed })] : []),
    ...(recheck.unreachable > 0 ? [t('sourcesUnreachable', { count: recheck.unreachable })] : []),
  ].join(` ${t('and')} `) : ''
  const files = folder ? [
    ...(folder.changed > 0 ? [t('filesChanged', { count: folder.changed })] : []),
    ...(folder.missing > 0 ? [t('filesMissing', { count: folder.missing })] : []),
  ].join(` ${t('and')} `) : ''
  return `${sources ? ` ${t('seeSources', { found: sources })}` : ''}${files ? ` ${t('seeTheSources', { found: files })}` : ''}`
}

/** After an export: the frozen copy kept of what went out (none when that text was kept already) and what the sources showed; may be empty. */
export function exportedVersionNotice(args: { kept: boolean; open: number; recheck?: SourcesReread; folder?: FolderReread }): string {
  return `${args.kept ? `${t('frozenCopy')}${openAtThatMoment(args.open)}` : ''}${rereadNotes(args.recheck, args.folder)}`.trim()
}

// ---- files and sources

const impactText = (n: number): string => (n === 0 ? t('noClaimAffected') : t('claimsAffected', { count: n }))

/** The line about a file that is already a source (the same, changed or stored). */
export function offeredFileLine(name: string, status: string, impacts: number): string {
  return `${name}: ${status === 'unchanged' ? t('sameAsStored') : status === 'changed' ? `${t('changedWord')} ${impactText(impacts)} ${t('useNewText')}` : t('storedWord')}`
}

/** Why a dropped file could not be used. */
export const unreadableFileLine = (name: string, reason: string): string => t('unreadable', { name, reason })
export const emptyFileLine = (name: string): string => /\.pdf$/i.test(name) ? t('emptyPdf', { name }) : t('emptyFile', { name })
export const unsupportedFileLine = (name: string): string => t('unsupported', { name })

/** What Aielia says after files were added through the chat. */
export const filesAddedText = (lines: readonly string[], count: number): string =>
  `${lines.join('\n')}\n${t('filesStored', { count })}`

/** The notice after a file from the folder was offered as a source. */
export function folderFileNotice(path: string, r: { status: string; impacts: readonly unknown[] }): string | undefined {
  if (r.status === 'missing') return t('pathNotRead', { path })
  if (r.status === 'unsupported') return t('pathOnlyText', { path })
  if (r.status === 'changed') return `${t('pathChanged', { path })} ${impactText(r.impacts.length)} ${t('useNewText')}`
  if (r.status === 'added') return undefined
  return t('alreadySource', { path })
}

/** The notice after a web page source was read again. */
export function sourceReadNotice(r: { status: string; reason?: string; impacts: readonly { impact: string }[] }): string {
  if (r.status === 'read') return t('pageStored')
  if (r.status === 'unchanged') return t('pageSame')
  if (r.status === 'changed') {
    const n = r.impacts.filter((i) => i.impact !== 'none').length
    return t('pageChanged', { count: n })
  }
  return r.reason ?? t('pageNotRead')
}

/** The notice after a stored source was matched against claims. */
export function sourcePlacedNotice(r: { status: string; added: readonly unknown[] }): string {
  return r.status === 'failed' ? t('placeFailed') : r.added.length === 0 ? t('placeNone') : t('placed', { count: r.added.length })
}

/** The text of the first line of a new article made from a dropped file: its name without the extension. */
export const articleNameFromFile = (fileName: string): string => fileName.replace(/\.[^.]+$/, '').trim() || t('newArticle')

/** The file name an exported article gets. */
export const exportFileName = (meta: { name?: string; title?: string } | undefined): string => `${meta?.name ?? meta?.title ?? 'article'}.aielia-article.json`

/** The tab title while work goes on (`base` is the title without any prefix). */
export const BUSY_TITLE_PREFIX = /^(Working… · |✓ Done · )/
export const titleBase = (title: string): string => title.replace(BUSY_TITLE_PREFIX, '')
export const busyTitle = (base: string): string => `${t('working')} · ${base}`
export const doneTitle = (base: string): string => `✓ Done · ${base}`
