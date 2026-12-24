import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { MailIcon } from './mail-ui'
import { SpendBadge } from '../shared-ui/SpendBadge'
import type { SpendMeter } from '@buildaharness/runtime'

export interface AielaChatLine {
  id: number
  from: 'you' | 'aielia'
  text: string
  /** A richer answer (a list with links, say) drawn instead of the text. The text stays as the plain version. */
  node?: React.ReactNode
  /** The conversations the answer rests on; each opens from the line. */
  cited?: ReadonlyArray<{ threadId: string; subject: string }>
}

/** The tasks Aielia can be asked to do from the dropdown beside Send, grouped as the dropdown shows them. */
export interface TaskMenu {
  groups: ReadonlyArray<{ label: string; options: ReadonlyArray<{ value: string; label: string }> }>
  onPick: (value: string) => void
  /** A second, separate dropdown for how far back a task looks (as Write keeps its options in their own dropdown). Choosing a period runs nothing; the task uses it. */
  period?: { label: string; value: string; options: ReadonlyArray<{ value: string; label: string }>; onChange: (value: string) => void }
}

// The answer is written after reading mail, which other people wrote: no image is loaded, and a link is shown with its address rather than made
// something to click. Where the words shown are the address itself (a bare one in the text), it is written once.
const textOf = (node: React.ReactNode): string => (typeof node === 'string' ? node : Array.isArray(node) ? node.map(textOf).join('') : '')
const SAFE_MARKDOWN: Components = {
  a: ({ href, children }) => {
    const said = textOf(children)
    return <span>{children}{href && href !== said && href !== `mailto:${said}` ? ` (${href})` : ''}</span>
  },
}
function AnswerText({ text }: { text: string }): React.JSX.Element {
  return <ReactMarkdown remarkPlugins={[remarkGfm]} components={SAFE_MARKDOWN} disallowedElements={['img']}>{text}</ReactMarkdown>
}

const CITED_SHOWN = 3
function Cited({ cited, onOpen }: { cited: NonNullable<AielaChatLine['cited']>; onOpen?: (threadId: string) => void }): React.JSX.Element {
  const [all, setAll] = useState(false)
  const shown = all ? cited : cited.slice(0, CITED_SHOWN)
  return (
    <ul className="achat__cited" aria-label="Mail this answer used">
      {shown.map((c) => <li key={c.threadId}><button type="button" onClick={() => onOpen?.(c.threadId)}>{c.subject || '(no subject)'}</button></li>)}
      {shown.length < cited.length && <li><button type="button" onClick={() => setAll(true)}>{cited.length - shown.length} more</button></li>}
    </ul>
  )
}

interface Props {
  lines: readonly AielaChatLine[]
  input: string
  onInput: (v: string) => void
  onSend: (text?: string) => void
  /** Stops what is running. While busy, the Send button is this one. */
  onStop?: () => void
  /** Set once Stop was pressed and the step in flight is still finishing. */
  stopping?: boolean
  /** The open message the next question is about, with a way to leave it out. */
  about?: { label: string; onRemove: () => void }
  /** What has been spent on the AI, shown under the message box. Absent where nothing is spent (the sample). */
  spend?: SpendMeter
  /** Opens a conversation an answer cites. */
  onOpenCited?: (threadId: string) => void
  busy?: boolean
  /** Things worth asking, shown while the chat is empty; a click sends one. */
  suggestions?: readonly string[]
  /** A short line under the name ("Sample mailbox"). */
  subtitle?: string
  /** Replaces the empty-state sentence. */
  emptyText?: string
  /** The task dropdown in the compose bar (the same place as Write's mode box). Choosing a task runs it. */
  tasks?: TaskMenu
  /** What Aielia is doing now (a short phrase), shown in the chat while a task runs. */
  working?: string
  /** How far the running task is ("Reviewing mail", 120 of 266), shown in the working line and updated as it goes; gone when the task ends. */
  progress?: { label: string; done: number; total: number }
}

function Spent({ meter }: { meter: SpendMeter }): React.JSX.Element {
  const [, draw] = useState(0)
  useEffect(() => meter.subscribe(() => draw((n) => n + 1)), [meter])
  const s = meter.snapshot()
  const byType = Object.entries(meter.byType()).map(([id, v]) => ({ id, ...v })).sort((a, b) => b.usd - a.usd)
  return <div className="achat__spend"><SpendBadge usd={meter.spentUsd()} tokens={s.inputTokens + s.outputTokens} byType={byType} hostName="app" /></div>
}

/** The Aielia column of the Email page, drawn with the same chat look as Write: a header, the lines, the empty state with things to ask, and the composer. */
export function AielaChat(p: Props): React.JSX.Element {
  const list = useRef<HTMLUListElement | null>(null)
  const atBottom = useRef(true)
  useLayoutEffect(() => {
    const el = list.current
    if (el && atBottom.current) el.scrollTop = el.scrollHeight
  }, [p.lines.length])
  const box = useRef<HTMLTextAreaElement | null>(null)
  useEffect(() => {
    const el = box.current
    if (!el) return
    el.style.height = 'auto'
    // A hidden panel (the phone's other tabs) measures 0, so the box never goes below one line.
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 36), 160)}px`
  }, [p.input])
  return (
    <section className="achat" aria-label="Aielia">
      <header className="achat__head">
        <span className="achat__logo" aria-hidden="true"><MailIcon name="sparkle" size={16} /></span>
        <div className="achat__who">
          <h2>Aielia</h2>
          {p.subtitle && <p>{p.subtitle}</p>}
        </div>
      </header>
      <ul
        className="achat__lines" aria-live="polite" ref={list}
        onScroll={(e) => { const el = e.currentTarget; atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60 }}
      >
        {p.lines.map((l) => (
          <li key={l.id} className={`achat__line achat__line--${l.from}${l.node ? ' achat__line--rich' : ''}${!l.node && l.from === 'aielia' ? ' achat__line--md' : ''}`} data-from={l.from}>
            {l.node ?? (l.from === 'aielia' ? <AnswerText text={l.text} /> : l.text)}
            {l.cited && <Cited cited={l.cited} onOpen={p.onOpenCited} />}
          </li>
        ))}
        {p.working && (
          <li className="achat__line achat__line--aielia achat__line--working" role="status">
            {p.stopping ? 'Stopping after this step…' : `Aielia is working: ${p.working}…`}
            {p.progress && p.progress.total > 0 && (
              <div className="achat__count">
                <span>{p.progress.label}: {Math.min(p.progress.done, p.progress.total)} of {p.progress.total}</span>
                <div className="achat__countbar" role="progressbar" aria-label={p.progress.label} aria-valuemin={0} aria-valuemax={p.progress.total} aria-valuenow={Math.min(p.progress.done, p.progress.total)}>
                  <div style={{ width: `${Math.min(100, (p.progress.done / p.progress.total) * 100)}%` }} />
                </div>
              </div>
            )}
          </li>
        )}
        {p.lines.length === 0 && !p.working && (
          <li className="achat__empty">
            <span className="achat__emptyicon" aria-hidden="true"><MailIcon name="sparkle" size={22} /></span>
            <p>{p.emptyText ?? 'Ask about your mail, or have Aielia sort and draft for you.'}</p>
            {p.suggestions && p.suggestions.length > 0 && (
              <ul className="achat__chips" aria-label="Things to ask">
                {p.suggestions.map((s) => <li key={s}><button type="button" onClick={() => p.onSend(s)} disabled={p.busy}>{s}</button></li>)}
              </ul>
            )}
          </li>
        )}
      </ul>
      {p.tasks && (
        <div className="achat__tasks" role="group" aria-label="Tasks" title="Ask Aielia to do something with this mailbox. Everything here reads: nothing is moved, saved to Mail or sent.">
          {p.tasks.period && (
            <label className="achat__period">
              <span>{p.tasks.period.label}</span>
              <select aria-label={p.tasks.period.label} value={p.tasks.period.value} disabled={p.busy} onChange={(e) => p.tasks?.period?.onChange(e.target.value)}>
                {p.tasks.period.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>
          )}
          <select
            aria-label="Aielia task"
            value=""
            disabled={p.busy}
            onChange={(e) => { const v = e.target.value; if (v) p.tasks?.onPick(v) }}
          >
            <option value="">Ask or do…</option>
            {p.tasks.groups.map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </optgroup>
            ))}
          </select>
        </div>
      )}
      {p.about && (
        <p className="achat__about"><span>About: {p.about.label}</span><button type="button" className="email__iconbtn" aria-label="Ask without this message" title="Ask without this message" onClick={p.about.onRemove}>×</button></p>
      )}
      <div className="achat__compose">
        <textarea
          ref={box}
          aria-label="Ask Aielia"
          rows={1}
          value={p.input}
          placeholder="Ask Aielia about your mail"
          onChange={(e) => p.onInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!p.busy && p.input.trim()) p.onSend() } }}
        />
        {p.busy && p.onStop
          ? <button type="button" className="achat__send" aria-label="Stop" title="Stop" onClick={p.onStop} disabled={p.stopping}><MailIcon name="stop" /></button>
          : <button type="button" className="achat__send" aria-label="Send" title="Send" onClick={() => p.onSend()} disabled={p.busy || !p.input.trim()}><MailIcon name="send" /></button>}
      </div>
      {p.spend && <Spent meter={p.spend} />}
    </section>
  )
}
