import { useEffect, useRef, useState } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { MailIcon } from './mail-ui'
import { SpendBadge } from '../shared-ui/SpendBadge'
import { ChatPane, type ChatLine, type ChatPaneProps, type WorkProgress } from '../shared-ui/ChatPane'
import type { ChatModeBox } from '@buildaharness/runtime'
import type { SpendMeter } from '@buildaharness/runtime'

export interface AielaChatLine {
  id: number
  from: 'you' | 'aielia'
  text: string
  /** A richer answer (a list with links, say) drawn instead of the text. The text stays as the plain version. */
  node?: React.ReactNode
  /** Drawn after the answer: a proposal to apply, or what was done with it. */
  card?: React.ReactNode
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
  /** The model picker: absent where there is no model to pick (the sample in a browser). */
  model?: { value: string; suggestions: string[]; onChange: (model: string) => void }
  /** What a request for a change does (Auto or Just answer), beside Send. */
  mode?: ChatModeBox & { value: string; onChange: (value: string) => void }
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

/** The Aielia column of the Email page: the shared chat pane (model picker, mode, Stop, spend) with Email's tasks and the open message above the box. */
export function AielaChat(p: Props): React.JSX.Element {
  return <ChatPane shown {...useAielaChat(p)} />
}

/** The same as props for the shared app frame, which places the pane itself. */
export function useAielaChat(p: Props): Omit<ChatPaneProps, 'shown' | 'onClose'> {
  const busy = !!p.busy || !!p.working
  const started = useRef(0)
  if (!busy) started.current = 0
  else if (!started.current) started.current = Date.now()
  const done = p.progress ? Math.min(p.progress.done, p.progress.total) : 0
  const progress: WorkProgress | null = busy
    ? {
        kind: 'answer', plan: { steps: [] }, startedAt: started.current, stage: 0,
        label: p.working ? `Aielia is working: ${p.working}` : 'Aielia is answering',
        ...(p.working && p.progress && p.progress.total > 0 ? { detail: `${p.progress.label}: ${done} of ${p.progress.total}`, count: [done, p.progress.total] as const } : {}),
        ...(p.stopping ? { stopping: true } : {}),
        longNote: 'This one takes a while. You can keep reading your mail.',
      }
    : null
  const lines: ChatLine[] = p.lines.map((l) => ({
    id: l.id, from: l.from, text: l.text,
    node: l.node ? <div className="achat__rich">{l.node}</div> : l.from === 'aielia' ? <div className="achat__md"><AnswerText text={l.text} /></div> : undefined,
    extra: (l.card || l.cited) ? <>{l.card}{l.cited && <Cited cited={l.cited} onOpen={p.onOpenCited} />}</> : undefined,
  }))
  const toolbar = (
    <>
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
    </>
  )
  return {
    className: 'write__pane write__pane--chat achat', title: 'Aielia', ...(p.subtitle ? { subtitle: p.subtitle } : {}),
    lines, input: p.input, onInput: p.onInput, onSend: () => p.onSend(), busy, progress,
    ...(p.onStop ? { onStop: p.onStop } : {}),
    ...(p.model ? { model: p.model.value, suggestions: p.model.suggestions, onModel: p.model.onChange } : {}),
    ...(p.mode ? { mode: p.mode } : {}),
    inputLabel: 'Ask Aielia', inputPlaceholder: 'Ask Aielia about your mail', inputRows: 2, toolbar,
    empty: (
        <div className="achat__empty">
          <span className="achat__emptyicon" aria-hidden="true"><MailIcon name="sparkle" size={22} /></span>
          <p>{p.emptyText ?? 'Ask about your mail, or have Aielia sort and draft for you.'}</p>
          {p.suggestions && p.suggestions.length > 0 && (
            <ul className="achat__chips" aria-label="Things to ask">
              {p.suggestions.map((s) => <li key={s}><button type="button" onClick={() => p.onSend(s)} disabled={p.busy}>{s}</button></li>)}
            </ul>
          )}
        </div>
    ),
    footer: p.spend ? <Spent meter={p.spend} /> : undefined,
  }
}
