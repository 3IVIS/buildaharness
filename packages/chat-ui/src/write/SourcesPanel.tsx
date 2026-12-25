import { useState } from 'react'
import type { ArticleMeta, Claim, Link, Source } from '@buildaharness/aielia'
import { IconButton } from '../shared-ui/icons'
import { clipWithEllipsis, SOURCE_KIND_LABEL, SOURCE_FRESHNESS_LABEL, sourceName, splitAddress, groupSources, codeLinesOf, type SourceMapping as SharedMapping, type SourceGroup as SharedGroup } from '@buildaharness/runtime'

interface Props {
  meta: ArticleMeta
  busy: boolean
  /** Moves the cursor in the text to a claim a source backs. */
  onJump(position: number): void
  onRead(sourceId: string): void
  onAcceptNew(sourceId: string): void
}

export { splitAddress, groupSources, codeLinesOf }
export type SourceMapping = SharedMapping<Source, Claim, Link>
export type SourceGroup = SharedGroup<Source, Claim, Link>
const clip = clipWithEllipsis
const KIND_LABEL = SOURCE_KIND_LABEL
const FRESHNESS_LABEL = SOURCE_FRESHNESS_LABEL
const nameOf = sourceName

const oneLine = (t: string): string => t.replace(/\s+/g, ' ').trim()
const hoverText = (t: string): string => clip(t, 1500)

/** Every source of the article by file, with how many claims each file backs; opening a file lists the code lines and the claims they back, side by side. */
export function SourcesPanel({ meta, busy, onJump, onRead, onAcceptNew }: Props): React.JSX.Element {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  if (meta.sources.length === 0) return <p className="write__muted">No sources yet. Click in the text and add one under it, or drop a file in the chat.</p>
  const toggle = (key: string): void => setOpen((o) => { const n = new Set(o); if (!n.delete(key)) n.add(key); return n })
  return (
    <ul className="write__rows" aria-label="All sources of the article">
      {groupSources(meta).map((g) => {
        const first = g.sources[0]
        const readable = g.sources.filter((s) => (s.kind === 'web' || s.kind === 'code') && s.address !== undefined && /^https?:/.test(s.address))
        const changed = g.sources.filter((s) => s.fetchedPassage)
        const isOpen = open.has(g.key)
        const kinds = [...new Set(g.sources.map((s) => KIND_LABEL[s.kind]))]
        const freshness = [...new Set(g.sources.filter((s) => s.kind !== 'say_so').map((s) => FRESHNESS_LABEL[s.freshness]))]
        return (
          <li key={g.key}>
            <div className="write__rowmain">
              <div className="write__hline">
                {g.address !== undefined ? (
                  <span className="write__srcname" title={g.address}>
                    <span className="write__srcfile">{splitAddress(g.address).name}</span>
                    <span className="write__srcdir">{splitAddress(g.address).dir}</span>
                  </span>
                ) : (
                  <span className="write__srcfile" title={nameOf(first)}>{nameOf(first)}</span>
                )}
                {kinds.map((k) => <span key={k} className="write__badge">{k}</span>)}
                {freshness.map((f) => <span key={f} className="write__badge">{f}</span>)}
                <button type="button" className="write__badge write__srccount" aria-expanded={isOpen} disabled={g.mappings.length === 0} onClick={() => toggle(g.key)}>
                  {g.claimCount === 0 ? 'no claims yet' : `${g.claimCount} claim${g.claimCount === 1 ? '' : 's'}`}
                </button>
              </div>
              {changed.length > 0 && <div className="write__reason">{first.kind === 'code' ? 'The file has changed since you read it.' : 'The page has changed since you read it.'}</div>}
              {isOpen && (
                <ul className="write__srcmap" aria-label="Lines of this file and the claims they back">
                  {g.mappings.map(({ link, claim, source }) => {
                    const code = codeLinesOf(source)
                    const codeLine = oneLine(code.text.split('\n').find((l) => l.trim()) ?? '')
                    return (
                      <li key={link.id}>
                        <div className="write__srcline" title={hoverText(code.text)}>
                          {code.from !== undefined && <span className="write__srclines">{code.from === code.to ? code.from : `${code.from}–${code.to}`}</span>}
                          <code>{codeLine || '(no text kept)'}</code>
                        </div>
                        <div className="write__srcclaim">
                          <span aria-hidden="true">↳</span>
                          <button type="button" className="write__link" title={hoverText(claim.quote)} onClick={() => onJump(claim.position)}>{oneLine(claim.quote)}</button>
                          {link.origin === 'proposed' && <span className="write__badge">suggested</span>}
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
            <span className="write__rowacts">
              {readable.length > 0 && <IconButton label={readable.some((s) => s.passage) ? 'Read the page again' : 'Read the page'} icon="refresh" onClick={() => readable.forEach((s) => onRead(s.id))} disabled={busy} />}
              {changed.length > 0 && <IconButton label="Use the new text of this source" icon="check2" onClick={() => changed.forEach((s) => onAcceptNew(s.id))} />}
            </span>
          </li>
        )
      })}
    </ul>
  )
}
