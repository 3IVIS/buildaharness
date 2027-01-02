import { t as say } from '../messages/write'
import { mergeText } from '@buildaharness/runtime'
import { useDraft, useLeaveField } from '../shared-ui/drafts'
import { StaleDraft } from '../shared-ui/StaleDraft'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { lookupNote, claimsInRange, commentsInRange, effectiveSourceStatus, matchFolderFiles, sourcesForClaim, textUnitAt, type ArticleMeta } from '@buildaharness/aielia'
import { ICON_PATHS, Icon, IconButton } from '../shared-ui/icons'
import { Splitter } from '../shared-ui/Splitter'
import { NOTE_STATUS_LABEL, commentsToText, commentChanges, claimWhy, passageExcerpt, SOURCE_KIND_LABEL, type CommentChanges } from '@buildaharness/runtime'

const STATUS_LABEL = NOTE_STATUS_LABEL

export type NoteKind = 'comment' | 'source'

export { commentsToText, commentChanges }
export type { CommentChanges }

export type DockPane = 'comments' | 'sources' | 'issues' | 'links' | 'history'

interface Props {
  /** The other panes of the box, drawn by the page: what needs attention in the article, how the selected text links, how it read before. */
  issues: ReactNode
  issuesCount: number
  links: ReactNode
  history: ReactNode
  meta: ArticleMeta
  markdown: string
  selection: { start: number; end: number } | null
  /** The unit the selection was grown to with Select more (sentence, paragraph, section, article), when it was. */
  grownUnit?: string
  busy: boolean
  model: string
  /** How tall the writer dragged the box to, in pixels; undefined is its normal height. */
  height?: number
  /** Hides the box; the button for it sits in the box's top corner so it takes no room of its own. */
  onHide(): void
  onHeight(px: number | undefined): void
  /** Add what the writer typed, as a comment on the text or a source for it. A source that is a link is stored as a link; anything else as a passage. */
  onAdd(kind: NoteKind, text: string): void
  onFiles(files: File[]): void
  /** The comments on the selected text after the writer edited them as free text: the ones reworded, the new ones, the ones taken out. */
  /** Returns the save's promise: what was typed is kept until it is stored. */
  onSaveComments(changes: CommentChanges): unknown
  onDetach(claimId: string, sourceId: string): void
  onConfirm(claimId: string, sourceId: string): void
  onRead(sourceId: string): void
  onAcceptNew(sourceId: string): void
  /** Asks the writer which lines of a file to keep. */
  onLines(sourceId: string): void
  /** Files of a folder on the writer's computer, once one was chosen; `onPickFolder` is absent where the browser cannot pick one. */
  folder?: { name: string; files: string[] }
  onPickFolder?: () => void
  onUseFolderFile(path: string): void
  onCloseFolder(): void
  onCheck(claimId: string): void
  /** Looks for sources for a claim that has none, reads them and checks the claim. */
  onVerify(claimId: string): void
  /** Whether the page can search the web for a source. */
  canSearch: boolean
  /** Pages found for a claim, waiting for the writer to pick one. */
  candidates: Record<string, { title: string; url: string; snippet: string }[]>
  onFindSources(claimId: string): void
  onUseCandidate(claimId: string, url: string): void
  onDismissCandidates(claimId: string): void
}

const clip = (t: string, n: number): string => (t.length > n ? `${t.slice(0, n)}…` : t)
export const looksLikeLink = (t: string): boolean => (t.startsWith('http://') || t.startsWith('https://')) && !t.includes(' ') && !t.includes('\n')

const PLACEHOLDER: Record<NoteKind, string> = {
  get comment() { return say('writeComment') },
  get source() { return say('pasteBacking') },
}

const PANES: { id: DockPane; label: string }[] = [
  { id: 'comments', get label() { return say('tabComments') } },
  { id: 'sources', get label() { return say('tabSources') } },
  { id: 'issues', get label() { return say('tabIssues') } },
  { id: 'links', get label() { return say('tabLinks') } },
  { id: 'history', get label() { return say('tabHistory') } },
]

/** The open comments on one piece of text, as free text. What is typed is kept until stored; a comment added meanwhile is put together with it. */
function CommentBox({ id, saved, onSave }: { id: string; saved: string; onSave: (text: string) => unknown }): React.JSX.Element {
  const field = useLeaveField(id, saved, onSave, { merge: mergeText })
  return (
    <>
      <textarea
        aria-label={say('commentsOnThisText')}
        className="write__commenttext"
        value={field.text}
        placeholder={say('writeCommentsOnThisText')}
        onChange={(e) => field.set(e.target.value)}
        onBlur={field.commit}
      />
      {field.stale && <StaleDraft saved={saved} focused typed={field.text} onKeepMine={field.keepMine} onUseSaved={field.revert} />}
    </>
  )
}

/** The windows write.css treats as short. */
const SHORT_WINDOW = '(max-height: 500px)'

/**
 * Comments and sources for the text under the cursor, at the bottom of the page. Click in the text or highlight a phrase, a sentence, a
 * paragraph or a section: its comments and sources show here. One line adds to it: type a comment, paste a link or passage, or state your own
 * word; drop a file anywhere in this box, or use the paperclip.
 */
const UNIT_TITLE = { sentence: 'sentenceTitle', paragraph: 'paragraphTitle', section: 'sectionTitle', article: 'articleTitle' } as const

export function TextNotes({ issues, issuesCount, links, history, meta, markdown, selection, grownUnit, busy, model, height, onHide, onHeight, onAdd, onFiles, onSaveComments, onDetach, onConfirm, onRead, onAcceptNew, onLines, onVerify, folder, onPickFolder, onUseFolderFile, onCloseFolder, onCheck, canSearch, candidates, onFindSources, onUseCandidate, onDismissCandidates }: Props): React.JSX.Element {
  // On a short window (a zoomed page, a phone on its side) the box starts as its one line, so that the text above it can be read.
  const [collapsed, setCollapsed] = useState(() => window.matchMedia?.(SHORT_WINDOW).matches === true)
  useEffect(() => {
    const short = window.matchMedia?.(SHORT_WINDOW)
    const follow = (e: MediaQueryListEvent): void => setCollapsed(e.matches)
    short?.addEventListener?.('change', follow)
    return () => short?.removeEventListener?.('change', follow)
  }, [])
  const [pane, setPane] = useState<DockPane>('comments')
  const { value: text, set: setText } = useDraft(`write:${meta.id}:add`, '')
  const [over, setOver] = useState(false)
  const picker = useRef<HTMLInputElement | null>(null)
  const [fileQuery, setFileQuery] = useState('')
  const kind: NoteKind = pane === 'sources' ? 'source' : 'comment'
  const unit = selection ? textUnitAt(markdown, selection.start, selection.end) : undefined
  const claims = unit ? claimsInRange(meta, unit) : []
  /** What the box is about, whichever tab is open: the unit picked with Select more, the sentence under the cursor, or a phrase picked out by hand. */
  const unitLabel = grownUnit ? say(UNIT_TITLE[grownUnit as keyof typeof UNIT_TITLE]) : selection && selection.start === selection.end ? say('sentenceTitle') : say('selectedText')
  const comments = unit ? commentsInRange(meta, unit) : []
  const open = comments.filter((c) => c.state === 'open')
  const saveComments = (typed: string): unknown => {
    const changes = commentChanges(open, typed)
    return changes.edit.length > 0 || changes.add.length > 0 || changes.remove.length > 0 ? onSaveComments(changes) : undefined
  }

  function submit(): void {
    const t = text.trim()
    if (!t || !unit) return
    onAdd(kind, t)
    setText('')
  }

  /** With nothing selected the box is one line saying how to fill it; it opens when there is text to be about. */
  const idle = !unit
  const dockRef = useRef<HTMLElement | null>(null)
  // The tabs sit in one line. When they do not all fit, an arrow at each end moves them along to show the ones that are hidden.
  const tabsRef = useRef<HTMLDivElement | null>(null)
  const [tabsMore, setTabsMore] = useState({ left: false, right: false })
  const measureTabs = (): void => {
    const el = tabsRef.current
    if (!el) return
    const next = { left: el.scrollLeft > 1, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 1 }
    setTabsMore((m) => (m.left === next.left && m.right === next.right ? m : next))
  }
  const shiftTabs = (dir: -1 | 1): void => { tabsRef.current?.scrollBy?.({ left: dir * Math.max(80, (tabsRef.current?.clientWidth ?? 200) * 0.6), behavior: 'smooth' }) }
  useEffect(() => {
    measureTabs()
    const el = tabsRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(measureTabs)
    watch.observe(el)
    return () => watch.disconnect()
  }, [idle])
  useEffect(() => { tabsRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }) }, [pane])
  return (
    <section
      ref={dockRef}
      className={`write__dock ${over ? 'is-over' : ''}${idle ? ' is-idle' : ''}${collapsed && !idle ? ' is-collapsed' : ''}`}
      style={height && !idle && !collapsed ? { height, maxHeight: '70%' } : undefined}
      aria-label={say('commentsAndSourcesForThis')}
      onDragOver={(e) => { e.preventDefault(); setOver(true) }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); const files = Array.from(e.dataTransfer.files); if (files.length > 0) onFiles(files) }}
    >
      {!idle && <Splitter label={say('heightOfTheBoxUnder')} axis="y" grow={-1} className="write__split--dock" measure={() => dockRef.current?.getBoundingClientRect().height ?? 200} limits={() => ({ min: 96, max: Math.round((dockRef.current?.parentElement?.clientHeight ?? 600) * 0.7) })} onSize={onHeight} onReset={() => onHeight(undefined)} />}
      <button type="button" className="write__dockchev" aria-label={say('hideTheBoxUnderThe')} title={say('hideTheBoxUnderThe')} onClick={onHide}>⌄</button>
      {idle ? (
        <p className="write__dockhead">
          <strong>{say('thisText')}</strong>
          <span className="write__dockfor">{say('clickInTheTextTo')}</span>
        </p>
      ) : (
        <button type="button" className="write__dockhead" onClick={() => setCollapsed((c) => !c)} aria-expanded={!collapsed} title={collapsed ? say('show') : say('hide')}>
          <strong>{unitLabel}</strong>
          <span className="write__dockfor">“{clip(unit.quote, 90)}”</span>
        </button>
      )}
      {!idle && <>
        <div className="write__docktabsbar">
          {tabsMore.left && <button type="button" className="write__tabarrow" aria-label={say('showTheTabsBefore')} title={say('showTheTabsBefore')} onClick={() => shiftTabs(-1)}>‹</button>}
          <div ref={tabsRef} className="write__docktabs" role="tablist" aria-label={say('whatToShowAboutThis')} onScroll={measureTabs}>
            {PANES.map((x) => (
              <button key={x.id} type="button" role="tab" aria-selected={pane === x.id} className={pane === x.id ? 'is-on' : ''} onClick={() => { setPane(x.id); setCollapsed(false) }}>
                {x.label}{x.id === 'issues' && issuesCount > 0 && <span className="write__badge">{issuesCount}</span>}
              </button>
            ))}
          </div>
          {tabsMore.right && <button type="button" className="write__tabarrow" aria-label={say('showTheTabsAfter')} title={say('showTheTabsAfter')} onClick={() => shiftTabs(1)}>›</button>}
        </div>
        {!collapsed && pane === 'issues' && <div className="write__dockbody"><div className="write__dockscroll" role="tabpanel" aria-label={say('issues')}>{issues}</div></div>}
        {!collapsed && pane === 'links' && <div className="write__dockbody"><div className="write__dockscroll" role="tabpanel" aria-label={say('links')}>{links}</div></div>}
        {!collapsed && pane === 'history' && <div className="write__dockbody"><div className="write__dockscroll" role="tabpanel" aria-label={say('historyOfThisText')}>{history}</div></div>}
        {!collapsed && unit && (pane === 'comments' || pane === 'sources') && (
          <div className="write__dockbody">
            <div className="write__dockscroll">
              {pane === 'comments' && (
                <>
                  <CommentBox key={`${meta.id}:${unit.quote}`} id={`write:${meta.id}:comments:${unit.quote}`} saved={commentsToText(open.map((c) => c.text))} onSave={saveComments} />
                  {comments.filter((c) => c.state !== 'open').length > 0 && (
                    <ul className="write__rows" aria-label={say('commentsDealtWith')}>
                      {comments.filter((c) => c.state !== 'open').map((c) => (
                        <li key={c.id}>
                          <span className="write__rowicon" title={say('comment2')}><Icon d={ICON_PATHS.comment} size={16} /></span>
                          <div className="write__rowmain">{c.text} <span className="write__badge">{c.state}</span></div>
                          <span className="write__rowacts"><IconButton label={say('deleteTheComment')} icon="close" onClick={() => onSaveComments({ edit: [], add: [], remove: [c.id] })} /></span>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
              {pane === 'sources' && unit && claims.length === 0 && <p className="write__muted">{say('nothingHereYet')}</p>}
              <ul className="write__rows">
                {pane === 'sources' && claims.map((c) => {
                  const srcs = sourcesForClaim(meta, c.id)
                  const status = effectiveSourceStatus(c, meta.sources)
                  return (
                    <li key={c.id} className="write__claimrow">
                      <span className="write__rowicon" title={say('claim')}><Icon d={ICON_PATHS.source} size={16} /></span>
                      <div className="write__rowmain">
                        {c.quote.trim() !== unit?.quote.trim() && <><span>{clip(c.quote, 120)}</span>{' '}</>}<span className={`write__badge write__badge--${status}`}>{STATUS_LABEL[status] ?? status}</span>
                        {claimWhy(c, status) && <div className="write__reason write__why">{say('why')}{' '}{claimWhy(c, status)}</div>}
                        {srcs.length === 0 && <div className="write__reason">{lookupNote(c, false) ?? say('noSourceYet')}</div>}
                        {candidates[c.id] && (
                          <div className="write__found" role="group" aria-label={say('pagesThatMayBackThis')}>
                            {candidates[c.id].length === 0 && <div className="write__reason">{say('theSearchFoundNothingNew')}</div>}
                            {candidates[c.id].map((r) => (
                              <div key={r.url} className="write__dsrc">
                                <span className="write__dsrcname">{r.title || r.url}</span>
                                <span className="write__rowacts"><IconButton label={say('useAsASource', { value: r.title || r.url })} icon="check" onClick={() => onUseCandidate(c.id, r.url)} disabled={busy} /></span>
                                <div className="write__reason">{r.url}{r.snippet ? ` · ${clip(r.snippet, 140)}` : ''}</div>
                              </div>
                            ))}
                            <button type="button" className="write__link" onClick={() => onDismissCandidates(c.id)}>{say('dismissThese')}</button>
                          </div>
                        )}
                        {srcs.map((s) => {
                          const link = meta.links.find((l) => l.kind === 'supported_by' && l.from.id === c.id && l.to.id === s.id)
                          const proposed = link?.origin === 'proposed'
                          return (
                            <div key={s.id} className="write__dsrc">
                              <span className="write__dsrcname">{s.kind === 'say_so' ? say('yourWord') : s.address ?? SOURCE_KIND_LABEL[s.kind]}{s.lines ? say('lines', { from: s.lines.from, to: s.lines.to }) : ''}</span>
                              <span className="write__badge">{proposed ? `${say('suggestedWord')}${link?.confidence !== undefined ? ` ${Math.round(link.confidence * 100)}%` : ''}` : s.freshness}</span>
                              <span className="write__rowacts">
                                {proposed && <IconButton label={say('useThisSource')} icon="check" onClick={() => onConfirm(c.id, s.id)} />}
                                {(s.kind === 'web' || s.kind === 'code') && s.address && /^https?:/.test(s.address) && <IconButton label={s.passage ? say('readThePageAgain') : say('readThePage')} icon="refresh" onClick={() => onRead(s.id)} disabled={busy} />}
                                {s.kind !== 'say_so' && s.passage !== undefined && <IconButton label={s.lines ? say('changeWhichLinesAreKept') : say('keepOnlySomeLines')} icon="lines" onClick={() => onLines(s.id)} disabled={busy} />}
                                {s.fetchedPassage && <IconButton label={say('useTheNewTextOf2')} icon="check2" onClick={() => onAcceptNew(s.id)} />}
                                <IconButton label={proposed ? say('dismissThisSuggestion') : say('removeThisSourceFromThe')} icon="close" onClick={() => onDetach(c.id, s.id)} />
                              </span>
                              <div className="write__reason">{link?.reason ? `${link.reason} · ` : ''}{s.note ?? (s.passage ? `“${passageExcerpt(s.passage, c.quote, c.check?.quote)}”` : say('aLinkOnlyPasteThe'))}{s.fetchedPassage ? ` · ${s.kind === 'code' ? say('fileChanged') : say('pageChanged')}` : ''}</div>
                            </div>
                          )
                        })}
                      </div>
                      <span className="write__rowacts">{canSearch && <IconButton label={say('findSourcesForThisClaim')} icon="view" onClick={() => onFindSources(c.id)} disabled={busy} />}{srcs.length === 0 && canSearch ? <IconButton label={say('lookForASourceAnd')} icon="check2" onClick={() => onVerify(c.id)} disabled={busy} /> : <IconButton label={say('checkThisClaimWith', { model })} icon="check2" onClick={() => onCheck(c.id)} disabled={busy || srcs.length === 0} />}</span>
                    </li>
                  )
                })}
              </ul>
            </div>
            {pane === 'sources' && folder && (
              <div className="write__found" role="group" aria-label={say('filesInTheFolder')}>
                <div className="write__dsrc">
                  <span className="write__dsrcname">{say('files', { name: folder.name, length: folder.files.length })}</span>
                  <span className="write__rowacts"><IconButton label={say('closeTheFolder')} icon="close" onClick={onCloseFolder} /></span>
                </div>
                <input aria-label={say('findAFileInThe')} value={fileQuery} onChange={(e) => setFileQuery(e.target.value)} placeholder={say('typePartOfAFile')} />
                {matchFolderFiles(folder.files, fileQuery).map((f) => (
                  <button key={f} type="button" className="write__link" disabled={!unit || busy} title={unit ? say('useThisFileAsA') : say('clickInTheTextFirst')} onClick={() => onUseFolderFile(f)}>{f}</button>
                ))}
              </div>
            )}
            {pane === 'sources' && <div className="write__dockadd" role="group" aria-label={say('addToThisText')}>
              <input
                aria-label={say('addToThisText')}
                value={text}
                disabled={!unit}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); submit() } }}
                placeholder={unit ? PLACEHOLDER[kind] : say('clickInTheTextFirst')}
              />
              <button type="button" className="write__iconbtn" aria-label={say('addAFileAsA')} title={say('addAFileAsA')} onClick={() => picker.current?.click()}><Icon d={ICON_PATHS.attach} /></button>
              {onPickFolder && <button type="button" className="write__iconbtn" aria-label={say('useFilesFromAFolder')} title={say('useFilesFromAFolder')} onClick={onPickFolder}><Icon d={ICON_PATHS.folder} /></button>}
              <input ref={picker} type="file" multiple hidden aria-label={say('chooseFiles')} onChange={(e) => { const files = Array.from(e.target.files ?? []); if (files.length > 0) onFiles(files); e.target.value = '' }} />
            </div>}
          </div>
        )}
      </>}
    </section>
  )
}
