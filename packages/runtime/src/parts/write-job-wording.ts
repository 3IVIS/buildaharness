// What the Write chat says and decides around a job, as pure functions: the lines after a job ends, the usage a request took, the conversation handed
// to the model, the wording of an edit, a draft, a suggestion, a check, a verification and a publish. The screen runs the jobs and draws the lines;
// every sentence and every decision here is testable without it. Lines that need the app's own diff wording take it as an argument.

import { RATE_LIMITED_MARK } from '../model-error'
import { storageProblem } from '../storage-problem'

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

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
    if (r.quiet && r.saysDone) lines.push(`${r.label}: done.${r.doneNote}`)
    // Stop came while the last step was already running (a model call cannot be taken back), so the work finished: say so, so it does not look ignored.
    if (r.stopRequested) lines.push('Stop came while the last step was already running, so it finished. If you did not want its result, the version saved before it is in History.')
    return { lines, reload: false }
  }
  if (r.status === 'stopped') return { lines: [`${r.label}: stopped. What was done before that stays; nothing after it ran.`], reload: true }
  return { lines: [`${r.label} did not finish: ${storageProblem(r.error) ?? (r.error instanceof Error ? r.error.message : String(r.error))}`], reload: false }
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

export const chatWorkLabel = (how: ChatHow): string => (how === 'edit' ? 'Editing' : how === 'suggest' ? 'Asking for edits' : 'Thinking')

/** An edit that needs a written draft: nothing open, nothing written, or a rewrite; never when only the outline changes. */
export const needsDraft = (how: ChatHow, scope: ChatScope, hasArticle: boolean, hasText: boolean, rewriting: boolean): boolean => how === 'edit' && scope !== 'outline' && (!hasArticle || !hasText || rewriting)

/** The note added to a change when pages the writer pointed to could not be read. */
export function unreadPagesNote(failed: readonly { url: string; reason: string }[]): string {
  return failed.length === 0 ? '' : `\n\nI could not read ${failed.map((f) => `${f.url} (${f.reason})`).join('; ')}, so the change does not follow ${failed.length === 1 ? 'it' : 'them'}.`
}

export const NO_BEARING_MESSAGE = 'Web search is not set up here, so I cannot look for sources online. It needs a Brave search key and a page proxy address, both in Settings under "Web pages and sources". Until then you can attach a repository in the chat pane, or add sources to the claims yourself.'

// ---- the wording of a result

const sectionLine = (changeText: string): string => (changeText ? `\n${changeText}` : '')

/** What Aielia says after writing a draft (or rewriting the article), or why it could not. */
export function draftResultText(d: { status: string; name?: string; reason?: string }, rewriting: boolean, changeText: string): string {
  if (d.status === 'drafted') return rewriting ? `Rewrote the article.${sectionLine(changeText)}\nUndo from History.` : `Wrote the first draft${d.name ? ` and named the article “${d.name}”` : ''}.`
  return `I could not ${rewriting ? 'rewrite the article' : 'write the draft'}${d.reason ? `: ${d.reason}` : ''}. The article is unchanged.`
}

export interface EditPart { status: string; reason?: string; applied?: readonly unknown[]; skipped?: number }

/** What Aielia says after an edit of the text or the outline (both in two steps when `second` is given); `*Change` is the app's wording of what moved. */
export function editResultText(args: { outline: boolean; first: EditPart; second?: EditPart; firstChange: string; bothChange: string }): string {
  const { outline, first: r, second } = args
  const undo = 'Undo from History.'
  if (second) {
    const wrote = second.status === 'applied' ? (second.applied?.length ?? 0) : 0
    const outlineDone = r.status === 'applied'
    const head = outlineDone && wrote > 0 ? `Reworked the outline and made ${plural(wrote, 'text change')}.`
      : outlineDone ? (second.status === 'failed' ? 'Reworked the outline, but I could not make the text changes.' : 'Reworked the outline; the text needed no change.')
      : wrote > 0 ? `Made ${plural(wrote, 'text change')}; the outline needed no change.`
      : second.status === 'failed' ? 'I could not make that edit. The article is unchanged.' : ''
    return head ? `${head}${sectionLine(args.bothChange)}\n${undo}` : 'Nothing to change for that.'
  }
  if (r.status === 'failed') return `I could not make that edit${r.reason ? `: ${r.reason}` : ''}. The ${outline ? 'outline' : 'article'} is unchanged.`
  if (r.status === 'nothing') return 'Nothing to change for that.'
  if (r.applied) return `Made ${plural(r.applied.length, 'change')}${(r.skipped ?? 0) > 0 ? ` (${r.skipped} did not fit)` : ''}.${sectionLine(args.firstChange)}\n${undo}`
  return `Reworked the outline.${sectionLine(args.firstChange)}\n${undo}`
}

/** What Aielia says after turning a request into suggestions. */
export function suggestResultText(failed: boolean, added: number): string {
  if (failed) return 'I could not turn that into edits.'
  if (added === 0) return 'Nothing to change for that.'
  return `Added ${plural(added, 'suggestion')}. Review ${added === 1 ? 'it' : 'them'} in Issues.`
}

/** The note added when what the writer said was not recorded in the article's notes. */
export const NOT_RECORDED_TAIL = '\n\nAny comments or corrections in your message were not added to the article\'s notes.'

// ---- style, links, check, verification

/** The one sentence about filling in the style sheet and the links from the text. */
export function prepareSummary(args: { filled: readonly string[]; styleReason?: string; hadBrief: boolean; linksStatus: string; linksReason?: string; linksAdded: number; hadLinks: number }): string {
  const s = args.filled.length > 0 ? `drafted the style sheet (${args.filled.join(', ')})` : args.styleReason ? `could not read a style from the text (${args.styleReason})` : args.hadBrief ? 'left the style sheet as it is, since it is already filled in' : 'found nothing to add to the style sheet'
  const l = args.linksStatus === 'failed' ? `the search for links could not run${args.linksReason ? ` (${args.linksReason})` : ''}`
    : args.linksAdded > 0 ? `found ${plural(args.linksAdded, 'possible link')} between sections to confirm`
    : args.hadLinks > 0 ? `found no new links between sections (${args.hadLinks} already ${args.hadLinks === 1 ? 'is' : 'are'} listed in the Links tab)`
    : 'found no links between sections'
  const failed = Boolean(args.styleReason) || args.linksStatus === 'failed'
  if (failed && `${args.styleReason}${args.linksReason}`.includes(RATE_LIMITED_MARK)) return `I ${s} and ${l}.`
  return `I ${s} and ${l}. ${failed ? 'Check your key and the model in Settings, or pick another model next to the chat, then try again.' : 'Edit anything that is off.'}`
}

const OUTCOME_LABEL: Record<string, string> = { contradicted: 'Contradicted', no_source_found: 'No source found', search_failed: 'Search failed' }

/** The lines of a verification report: the summary, up to 12 problems, the sources line and the note about suggested sources. */
export function verifyReportText(args: { entries: readonly { outcome: string; quote: string; reason?: string; found: readonly unknown[] }[]; summary: string; sourcesSummary: string }): string {
  const bad = ['no_source_found', 'contradicted', 'could_not_check', 'search_failed']
  const lines = args.entries.filter((e) => bad.includes(e.outcome)).slice(0, 12).map((e) => `• ${OUTCOME_LABEL[e.outcome] ?? 'Could not check'}: ${e.quote.slice(0, 100)}${e.outcome !== 'no_source_found' && e.reason ? ` (${e.reason.slice(0, 160)})` : ''}`)
  return [args.summary, ...lines, args.sourcesSummary, args.entries.some((e) => e.found.length > 0) ? 'Pages that were found are kept as suggested sources under the text: confirm the ones that are right.' : ''].filter(Boolean).join('\n')
}

/** The line before the report of a check that was stopped early. */
export const stoppedEarlyNote = (checked: number, leftOver: number): string =>
  `Stopped early: ${checked} claim${checked === 1 ? ' was' : 's were'} checked and ${leftOver} ${leftOver === 1 ? 'is' : 'are'} left for another run.\n`

/** What Aielia says after finding and checking the factual claims. `statuses` is the effective source status of each factual claim. */
export function checkResultText(args: { ran: boolean; statuses: readonly string[]; flagged: number }): string {
  if (!args.ran) return 'The check could not run, so nothing was marked as checked.'
  const total = args.statuses.length
  const supported = args.statuses.filter((x) => x === 'supported').length
  const unsourced = args.statuses.filter((x) => x === 'none' || x === 'attached').length
  return `I found ${plural(total, 'factual claim')}: ${supported} supported, ${unsourced} without a checked source, ${total - supported - unsourced} to look at.${args.flagged > 0 ? ` ${plural(args.flagged, 'other section')} may need a look because of what changed.` : ''} Details are in Issues.`
}

/** The notice after publishing: what was still open, and what changed in the sources and the folder since they were read. */
export function publishNotice(args: { open: number; recheck?: SourcesReread; folder?: FolderReread }): string {
  return `Published as a frozen snapshot.${openAtThatMoment(args.open)}${rereadNotes(args.recheck, args.folder)}`
}

export interface SourcesReread { changed: number; unreachable: number }
export interface FolderReread { changed: number; missing: number }

const openAtThatMoment = (open: number): string => (open > 0 ? ` ${open} item${open === 1 ? ' was' : 's were'} still open; ${open === 1 ? 'it is' : 'they are'} recorded with it.` : '')

/** What reading the sources and the folder again found, or nothing. */
function rereadNotes(recheck?: SourcesReread, folder?: FolderReread): string {
  const sources = recheck ? [recheck.changed > 0 ? `${recheck.changed} web source${recheck.changed === 1 ? ' has' : 's have'} changed since you read ${recheck.changed === 1 ? 'it' : 'them'}` : '', recheck.unreachable > 0 ? `${recheck.unreachable} could not be reached` : ''].filter(Boolean).join(' and ') : ''
  const files = folder && (folder.changed > 0 || folder.missing > 0) ? [folder.changed > 0 ? `${plural(folder.changed, 'file')} from the folder ${folder.changed === 1 ? 'has' : 'have'} changed` : '', folder.missing > 0 ? `${folder.missing} could not be found` : ''].filter(Boolean).join(' and ') : ''
  return `${sources ? ` ${sources}: see Sources.` : ''}${files ? ` ${files} since you read them: see the sources.` : ''}`
}

/** After an export: the frozen copy kept of what went out (none when that text was kept already) and what the sources showed; may be empty. */
export function exportedVersionNotice(args: { kept: boolean; open: number; recheck?: SourcesReread; folder?: FolderReread }): string {
  return `${args.kept ? `A frozen copy of this version is in History.${openAtThatMoment(args.open)}` : ''}${rereadNotes(args.recheck, args.folder)}`.trim()
}

// ---- files and sources

const impactText = (n: number): string => (n === 0 ? 'No claim looks affected.' : `${plural(n, 'claim')} may be affected.`)

/** The line about a file that is already a source (the same, changed or stored). */
export function offeredFileLine(name: string, status: string, impacts: number): string {
  return `${name}: ${status === 'unchanged' ? 'the same as the stored copy.' : status === 'changed' ? `changed. ${impactText(impacts)} Use the new text from the source row when you are ready.` : 'stored.'}`
}

/** Why a dropped file could not be used. */
export const unreadableFileLine = (name: string, reason: string): string => `${name}: could not be read (${reason}).`
export const emptyFileLine = (name: string): string => `${name}: has no text I can read${/\.pdf$/i.test(name) ? ' (a scanned PDF is a picture of text)' : ''}.`
export const unsupportedFileLine = (name: string): string => `${name}: only text, code, PDF and Word (.docx) files can be read.`

/** What Aielia says after files were added through the chat. */
export const filesAddedText = (lines: readonly string[], count: number): string =>
  `${lines.join('\n')}\nI stored ${count === 1 ? 'it' : 'them'} and looked for the claims they bear on. Click in the text to see and confirm them under it.`

/** The notice after a file from the folder was offered as a source. */
export function folderFileNotice(path: string, r: { status: string; impacts: readonly unknown[] }): string | undefined {
  if (r.status === 'missing') return `${path} could not be read. Choose the folder again if it moved.`
  if (r.status === 'unsupported') return `${path}: only text and code files can be read for now.`
  if (r.status === 'changed') return `${path} has changed since you read it. ${impactText(r.impacts.length)} Use the new text from the source row when you are ready.`
  if (r.status === 'added') return undefined
  return `${path} is already a source and is unchanged.`
}

/** The notice after a web page source was read again. */
export function sourceReadNotice(r: { status: string; reason?: string; impacts: readonly { impact: string }[] }): string {
  if (r.status === 'read') return 'I read the page and stored its text.'
  if (r.status === 'unchanged') return 'The page has not changed.'
  if (r.status === 'changed') {
    const n = r.impacts.filter((i) => i.impact !== 'none').length
    return `The page has changed. ${plural(n, 'claim')} may be affected. Accept the new text to use it.`
  }
  return r.reason ?? 'The page could not be read.'
}

/** The notice after a stored source was matched against claims. */
export function sourcePlacedNotice(r: { status: string; added: readonly unknown[] }): string {
  return r.status === 'failed' ? 'Source stored. Finding where it belongs could not run.' : r.added.length === 0 ? 'Source stored. I did not find a claim it bears on.' : `Source stored. It may back ${plural(r.added.length, 'claim')}: click in the text to confirm.`
}

/** The text of the first line of a new article made from a dropped file: its name without the extension. */
export const articleNameFromFile = (fileName: string): string => fileName.replace(/\.[^.]+$/, '').trim() || 'New article'

/** The file name an exported article gets. */
export const exportFileName = (meta: { name?: string; title?: string } | undefined): string => `${meta?.name ?? meta?.title ?? 'article'}.aielia-article.json`

/** The tab title while work goes on (`base` is the title without any prefix). */
export const BUSY_TITLE_PREFIX = /^(Working… · |✓ Done · )/
export const titleBase = (title: string): string => title.replace(BUSY_TITLE_PREFIX, '')
export const busyTitle = (base: string): string => `Working… · ${base}`
export const doneTitle = (base: string): string => `✓ Done · ${base}`
