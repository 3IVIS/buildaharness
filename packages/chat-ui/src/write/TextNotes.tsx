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
  comment: 'Write a comment on this text',
  source: 'Paste a link or a passage that backs this text',
}

const PANES: { id: DockPane; label: string }[] = [
  { id: 'comments', label: 'Comments' },
  { id: 'sources', label: 'Sources' },
  { id: 'issues', label: 'Issues' },
  { id: 'links', label: 'Links' },
  { id: 'history', label: 'History' },
]

/** The open comments on one piece of text, as free text. What is typed is kept until stored; a comment added meanwhile is put together with it. */
function CommentBox({ id, saved, onSave }: { id: string; saved: string; onSave: (text: string) => unknown }): React.JSX.Element {
  const field = useLeaveField(id, saved, onSave, { merge: mergeText })
  return (
    <>
      <textarea
        aria-label="Comments on this text"
        className="write__commenttext"
        value={field.text}
        placeholder="Write comments on this text. Leave a blank line between one comment and the next."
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
  const unitLabel = grownUnit ? grownUnit[0].toUpperCase() + grownUnit.slice(1) : selection && selection.start === selection.end ? 'Sentence' : 'Selected text'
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
      aria-label="Comments and sources for this text"
      onDragOver={(e) => { e.preventDefault(); setOver(true) }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); const files = Array.from(e.dataTransfer.files); if (files.length > 0) onFiles(files) }}
    >
      {!idle && <Splitter label="Height of the box under the text" axis="y" grow={-1} className="write__split--dock" measure={() => dockRef.current?.getBoundingClientRect().height ?? 200} limits={() => ({ min: 96, max: Math.round((dockRef.current?.parentElement?.clientHeight ?? 600) * 0.7) })} onSize={onHeight} onReset={() => onHeight(undefined)} />}
      <button type="button" className="write__dockchev" aria-label="Hide the box under the text" title="Hide the box under the text" onClick={onHide}>⌄</button>
      {idle ? (
        <p className="write__dockhead">
          <strong>This text</strong>
          <span className="write__dockfor">Click in the text to comment or add a source</span>
        </p>
      ) : (
        <button type="button" className="write__dockhead" onClick={() => setCollapsed((c) => !c)} aria-expanded={!collapsed} title={collapsed ? 'Show' : 'Hide'}>
          <strong>{unitLabel}</strong>
          <span className="write__dockfor">“{clip(unit.quote, 90)}”</span>
        </button>
      )}
      {!idle && <>
        <div className="write__docktabsbar">
          {tabsMore.left && <button type="button" className="write__tabarrow" aria-label="Show the tabs before" title="Show the tabs before" onClick={() => shiftTabs(-1)}>‹</button>}
          <div ref={tabsRef} className="write__docktabs" role="tablist" aria-label="What to show about this text" onScroll={measureTabs}>
            {PANES.map((x) => (
              <button key={x.id} type="button" role="tab" aria-selected={pane === x.id} className={pane === x.id ? 'is-on' : ''} onClick={() => { setPane(x.id); setCollapsed(false) }}>
                {x.label}{x.id === 'issues' && issuesCount > 0 && <span className="write__badge">{issuesCount}</span>}
              </button>
            ))}
          </div>
          {tabsMore.right && <button type="button" className="write__tabarrow" aria-label="Show the tabs after" title="Show the tabs after" onClick={() => shiftTabs(1)}>›</button>}
        </div>
        {!collapsed && pane === 'issues' && <div className="write__dockbody"><div className="write__dockscroll" role="tabpanel" aria-label="Issues">{issues}</div></div>}
        {!collapsed && pane === 'links' && <div className="write__dockbody"><div className="write__dockscroll" role="tabpanel" aria-label="Links">{links}</div></div>}
        {!collapsed && pane === 'history' && <div className="write__dockbody"><div className="write__dockscroll" role="tabpanel" aria-label="History of this text">{history}</div></div>}
        {!collapsed && unit && (pane === 'comments' || pane === 'sources') && (
          <div className="write__dockbody">
            <div className="write__dockscroll">
              {pane === 'comments' && (
                <>
                  <CommentBox key={`${meta.id}:${unit.quote}`} id={`write:${meta.id}:comments:${unit.quote}`} saved={commentsToText(open.map((c) => c.text))} onSave={saveComments} />
                  {comments.filter((c) => c.state !== 'open').length > 0 && (
                    <ul className="write__rows" aria-label="Comments dealt with">
                      {comments.filter((c) => c.state !== 'open').map((c) => (
                        <li key={c.id}>
                          <span className="write__rowicon" title="Comment"><Icon d={ICON_PATHS.comment} size={16} /></span>
                          <div className="write__rowmain">{c.text} <span className="write__badge">{c.state}</span></div>
                          <span className="write__rowacts"><IconButton label="Delete the comment" icon="close" onClick={() => onSaveComments({ edit: [], add: [], remove: [c.id] })} /></span>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
              {pane === 'sources' && unit && claims.length === 0 && <p className="write__muted">Nothing here yet.</p>}
              <ul className="write__rows">
                {pane === 'sources' && claims.map((c) => {
                  const srcs = sourcesForClaim(meta, c.id)
                  const status = effectiveSourceStatus(c, meta.sources)
                  return (
                    <li key={c.id} className="write__claimrow">
                      <span className="write__rowicon" title="Claim"><Icon d={ICON_PATHS.source} size={16} /></span>
                      <div className="write__rowmain">
                        {c.quote.trim() !== unit?.quote.trim() && <><span>{clip(c.quote, 120)}</span>{' '}</>}<span className={`write__badge write__badge--${status}`}>{STATUS_LABEL[status] ?? status}</span>
                        {claimWhy(c, status) && <div className="write__reason write__why">Why: {claimWhy(c, status)}</div>}
                        {srcs.length === 0 && <div className="write__reason">{lookupNote(c, false) ?? 'No source yet.'}</div>}
                        {candidates[c.id] && (
                          <div className="write__found" role="group" aria-label="Pages that may back this claim">
                            {candidates[c.id].length === 0 && <div className="write__reason">The search found nothing new.</div>}
                            {candidates[c.id].map((r) => (
                              <div key={r.url} className="write__dsrc">
                                <span className="write__dsrcname">{r.title || r.url}</span>
                                <span className="write__rowacts"><IconButton label={`Use ${r.title || r.url} as a source`} icon="check" onClick={() => onUseCandidate(c.id, r.url)} disabled={busy} /></span>
                                <div className="write__reason">{r.url}{r.snippet ? ` · ${clip(r.snippet, 140)}` : ''}</div>
                              </div>
                            ))}
                            <button type="button" className="write__link" onClick={() => onDismissCandidates(c.id)}>Dismiss these</button>
                          </div>
                        )}
                        {srcs.map((s) => {
                          const link = meta.links.find((l) => l.kind === 'supported_by' && l.from.id === c.id && l.to.id === s.id)
                          const proposed = link?.origin === 'proposed'
                          return (
                            <div key={s.id} className="write__dsrc">
                              <span className="write__dsrcname">{s.kind === 'say_so' ? 'Your word' : s.address ?? SOURCE_KIND_LABEL[s.kind]}{s.lines ? ` · lines ${s.lines.from}–${s.lines.to}` : ''}</span>
                              <span className="write__badge">{proposed ? `suggested${link?.confidence !== undefined ? ` ${Math.round(link.confidence * 100)}%` : ''}` : s.freshness}</span>
                              <span className="write__rowacts">
                                {proposed && <IconButton label="Use this source" icon="check" onClick={() => onConfirm(c.id, s.id)} />}
                                {(s.kind === 'web' || s.kind === 'code') && s.address && /^https?:/.test(s.address) && <IconButton label={s.passage ? 'Read the page again' : 'Read the page'} icon="refresh" onClick={() => onRead(s.id)} disabled={busy} />}
                                {s.kind !== 'say_so' && s.passage !== undefined && <IconButton label={s.lines ? 'Change which lines are kept' : 'Keep only some lines'} icon="lines" onClick={() => onLines(s.id)} disabled={busy} />}
                                {s.fetchedPassage && <IconButton label="Use the new text of this page" icon="check2" onClick={() => onAcceptNew(s.id)} />}
                                <IconButton label={proposed ? 'Dismiss this suggestion' : 'Remove this source from the text'} icon="close" onClick={() => onDetach(c.id, s.id)} />
                              </span>
                              <div className="write__reason">{link?.reason ? `${link.reason} · ` : ''}{s.note ?? (s.passage ? `“${passageExcerpt(s.passage, c.quote, c.check?.quote)}”` : 'A link only: paste the passage to check against it.')}{s.fetchedPassage ? (s.kind === 'code' ? ' · The file has changed since you read it.' : ' · The page has changed since you read it.') : ''}</div>
                            </div>
                          )
                        })}
                      </div>
                      <span className="write__rowacts">{canSearch && <IconButton label="Find sources for this claim" icon="view" onClick={() => onFindSources(c.id)} disabled={busy} />}{srcs.length === 0 && canSearch ? <IconButton label="Look for a source and check this claim" icon="check2" onClick={() => onVerify(c.id)} disabled={busy} /> : <IconButton label={`Check this claim with ${model}`} icon="check2" onClick={() => onCheck(c.id)} disabled={busy || srcs.length === 0} />}</span>
                    </li>
                  )
                })}
              </ul>
            </div>
            {pane === 'sources' && folder && (
              <div className="write__found" role="group" aria-label="Files in the folder">
                <div className="write__dsrc">
                  <span className="write__dsrcname">{folder.name} · {folder.files.length} files</span>
                  <span className="write__rowacts"><IconButton label="Close the folder" icon="close" onClick={onCloseFolder} /></span>
                </div>
                <input aria-label="Find a file in the folder" value={fileQuery} onChange={(e) => setFileQuery(e.target.value)} placeholder="Type part of a file name" />
                {matchFolderFiles(folder.files, fileQuery).map((f) => (
                  <button key={f} type="button" className="write__link" disabled={!unit || busy} title={unit ? 'Use this file as a source for the text' : 'Click in the text first'} onClick={() => onUseFolderFile(f)}>{f}</button>
                ))}
              </div>
            )}
            {pane === 'sources' && <div className="write__dockadd" role="group" aria-label="Add to this text">
              <input
                aria-label="Add to this text"
                value={text}
                disabled={!unit}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); submit() } }}
                placeholder={unit ? PLACEHOLDER[kind] : 'Click in the text first'}
              />
              <button type="button" className="write__iconbtn" aria-label="Add a file as a source" title="Add a file as a source" onClick={() => picker.current?.click()}><Icon d={ICON_PATHS.attach} /></button>
              {onPickFolder && <button type="button" className="write__iconbtn" aria-label="Use files from a folder on this computer" title="Use files from a folder on this computer" onClick={onPickFolder}><Icon d={ICON_PATHS.folder} /></button>}
              <input ref={picker} type="file" multiple hidden aria-label="Choose files" onChange={(e) => { const files = Array.from(e.target.files ?? []); if (files.length > 0) onFiles(files); e.target.value = '' }} />
            </div>}
          </div>
        )}
      </>}
    </section>
  )
}
