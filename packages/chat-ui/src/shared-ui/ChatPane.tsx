import type { ChatModeBox as ModeOptions } from '@buildaharness/runtime'
import { ModelPicker } from './ModelPicker'
import { Markdown } from './Markdown'
import { DictationButton } from './Dictation'
import { PRIVACY_URL, TERMS_URL } from '@buildaharness/aielia'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AI_DISCLOSURE, CLI_DEFAULT_LABEL, NAME_CLOSE, NAME_OPEN, modelLabel, checklistAt, elapsedText, stageSentence, workPlan, type WorkKind, type ResultLine } from '@buildaharness/aielia'
import { ICON_PATHS, Icon, IconButton } from './icons'
import './chat-pane.css'

/** A background model call as the chat shows it: its kind (which checklist), the stage it is at, and a finer step inside the stage. */
export interface WorkProgress {
  kind: WorkKind
  /** The stages of a job whose app has its own checklists; used instead of the kind's. */
  plan?: { steps: readonly string[] }
  label: string
  stage: number
  detail?: string
  startedAt: number
  /** How far through a counted job (claims checked, categories worked through). */
  count?: readonly [number, number]
  /** How long this kind of job usually takes, as a sentence ("Usually about 20 s"), from the writer's own earlier runs. */
  usually?: string
  /** The newest finished pieces of a counted job (claims checked so far), with how each came out. */
  results?: readonly ResultLine[]
  /** The words of a plain answer so far, while it is being written. */
  streamed?: string
  /** Stop was pressed; the job ends at its next step. */
  stopping?: boolean
  /** Said once a job has gone on a while, in place of the sentence about the article. */
  longNote?: string
  /** The job is over and the last step is shown ticked for a moment before it goes. */
  finishing?: boolean
}

/** The text of one chat line: a paragraph for each line of text, section names (marked by the page) in a colour, and a bold label on the summary lines ("• Outline: …"). */
function LineText({ text, answer }: { text: string; answer?: boolean }): React.JSX.Element {
  const marked = (t: string): (string | React.JSX.Element)[] =>
    t.split(NAME_OPEN).flatMap((piece, i) => {
      if (i === 0) return [piece]
      const end = piece.indexOf(NAME_CLOSE)
      return end < 0 ? [piece] : [<span key={i} className="write__name">{piece.slice(0, end)}</span>, piece.slice(end + 1)]
    })
  // A model's answer often marks words bold or starts a line with a heading mark: shown as such, not as the marks themselves.
  const names = (t: string): React.ReactNode =>
    !answer ? marked(t) : t.replace(/^#{1,6} +(.*)$/, '**$1**').split(/\*\*(?=\S)([^*]*?\S)\*\*/).map((piece, i) => (i % 2 ? <strong key={i}>{marked(piece)}</strong> : <span key={i}>{marked(piece)}</span>))
  return (
    <div className="write__lines">
      {text.split('\n').map((line, i) => {
        if (!line.trim()) return <div key={i} className="write__ln write__ln--gap" />
        const bullet = /^• ([A-Za-z ]{3,14}): (.*)$/.exec(line)
        return bullet
          ? <div key={i} className="write__ln write__ln--bullet"><b className="write__lab">{bullet[1]}:</b> {names(bullet[2])}</div>
          : <div key={i} className="write__ln">{names(line)}</div>
      })}
    </div>
  )
}

/**
 * Whether a line is a reply written as Markdown. What the person typed stays as typed, and so does a report the app put together itself,
 * which is recognised by its own marks: marked section names, or "• Label:" lines.
 */
const isAnswer = (l: { from: 'you' | 'aielia'; record?: boolean; text: string }): boolean =>
  l.from === 'aielia' && !l.record && !l.text.includes(NAME_OPEN) && !/^• [A-Za-z ]{3,14}: /m.test(l.text)

/** What hovering a record line says. */
export const RECORD_HINT = 'A record of an action in the interface, not a chat message'

export interface ChatLine<U = unknown> {
  /** A richer answer drawn instead of the text, and something drawn after it (cards, links). The text stays as the plain version. */
  node?: React.ReactNode
  extra?: React.ReactNode
  id: number
  /** The React key, for a host whose lines have their own ids. */
  key?: string
  /** No box of its own: a card or a status that brings its look. */
  bare?: boolean
  from: 'you' | 'aielia'
  text: string
  model?: string
  /** What the request that ended with this line used: tokens, time and cost, in small type. */
  usage?: string
  /** The line records an action taken in the interface (a button, a drop, a setting), not something said in the chat; it is drawn quieter and says so on hover. */
  record?: boolean
  /** The reply came from the conversation with the assistant, which remembers it. */
  session?: boolean
  /** A button under the line, for the one thing that gets the person further (such as adding a key). The host's `onAction` gets the id. */
  action?: { id: string; label: string }
  /** What the host needs to take the reply back (Write: the version saved before an edit, and a fingerprint of the text after). */
  undo?: U
}

/** The mode box: its options and hints come from the chat mode part (`chatModeBox`); the choice is the host's. */
export interface ChatModeBox {
  value: string
  options: ModeOptions['options']
  /** What hovering the box says, by mode. */
  hints?: ModeOptions['hints']
  onChange: (value: string) => void
  /** Drawn beside the box, such as a "?" that explains the choice where hovering cannot. */
  help?: React.ReactNode
}

export interface ChatPaneProps {
  lines: ChatLine[]
  /** The chat's model. With no `onModel` there is no picker (a screen with no model to pick). */
  model?: string
  suggestions?: string[]
  onModel?: (model: string) => void
  /** The pane's heading (default "Chat") and a short line under it. */
  title?: React.ReactNode
  subtitle?: string
  /** What the message box is called (default "Message"). */
  inputLabel?: string
  inputRows?: number
  /** Drawn while the chat is empty, in place of `emptyText`. */
  empty?: React.ReactNode
  /** Under the message box, above the disclaimer (a spend badge for a host with no status line). */
  footer?: React.ReactNode
  /** The spend badge. A screen in AppShell shows it in its header; a pane on its own shows it under the message box. */
  spend?: React.ReactNode
  /** A line's button was pressed. */
  onLineAction?: (id: string) => void
  input: string
  onInput: (value: string) => void
  /** The box that says what a request for a change does; a host with no such choice leaves it out. */
  mode?: ChatModeBox
  busy: boolean
  /** What a command sent through the chat is doing now; shown as the last line until the result or the error replaces it. */
  progress?: WorkProgress | null
  /** Stops the job that is running, at its next step. */
  onStop?: () => void
  /** Called before `onStop` when the Stop button was pressed by keyboard, for a host whose message box is off until the job ends. */
  onStopByKeyboard?: () => void
  shown: boolean
  onSend: () => void
  /** Sends the last message again in place of it and its reply. */
  onResend?: () => void
  /** Closes the chat sheet on a phone. Absent: the pane has no close button. */
  onClose?: () => void
  /** The host's own row of actions above the message box (Write's adjust bar). */
  toolbar?: React.ReactNode
  /** Files dropped on the chat; with no handler a drop does nothing. */
  onDropFiles?: (files: File[]) => void
  /** The line shown while the chat is empty. */
  emptyText?: string
  inputPlaceholder?: string
  /** The class of the pane, so a host's stylesheet can place it. */
  className?: string
  /** In place of the model picker, for a host that draws its own. */
  modelSlot?: React.ReactNode
  /** More in the heading, after the model. */
  head?: React.ReactNode
  /** List items after the lines and the working block; while given, the empty line is left out. */
  afterLines?: React.ReactNode
  /** Something else that grows at the bottom, to follow as new lines are. */
  followKey?: unknown
  /** Which conversation the lines belong to: another one opens at its latest line, wherever the writer had scrolled. */
  chatId?: string
  inputRef?: React.Ref<HTMLTextAreaElement>
  /** A key in the message box, before the pane's own; true when the host has taken it. */
  onInputKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => boolean
  onInputPaste?: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void
  inputDisabled?: boolean
  /** The first buttons under the message box. */
  leading?: React.ReactNode
  /** Whether Send (and Enter) may go; left out, when not busy and something is typed. */
  canSend?: boolean
  /** Words on the send button in place of the arrow, such as "Add your key". */
  sendLabel?: string
  hideSend?: boolean
  /** Only a drag of files is taken; a drag of text is left to the message box. */
  filesOnlyDrop?: boolean
}

/** The chat: always visible on a wide screen. The model is picked next to the title; every answer says which model wrote it. */
export function ChatPane(p: ChatPaneProps): React.JSX.Element {
  // The chat follows new lines and the working block while the writer is at the bottom; a writer who has scrolled up to read is left alone,
  // unless they have just sent a message.
  const list = useRef<HTMLUListElement | null>(null)
  const atBottom = useRef(true)
  const shownChat = useRef(p.chatId)
  const lastFrom = p.lines.at(-1)?.from
  const working = Boolean(p.progress)
  const lastYours = [...p.lines].reverse().find((l) => l.from === 'you' && !l.record)?.id
  const seenYours = useRef(lastYours)
  const { stage, detail, streamed, finishing } = p.progress ?? {}
  const canSend = p.canSend ?? (!p.busy && Boolean(p.input.trim()))
  useLayoutEffect(() => {
    const el = list.current
    if (shownChat.current !== p.chatId) { shownChat.current = p.chatId; atBottom.current = true }
    // Something just asked for is brought into view, also where a note about it came after it.
    if (seenYours.current !== lastYours) { seenYours.current = lastYours; atBottom.current = true }
    // An empty chat stays at its top, where what it shows instead begins.
    if (el && (p.lines.length > 0 || working) && (atBottom.current || lastFrom === 'you')) { el.scrollTop = el.scrollHeight; atBottom.current = true }
  }, [p.lines.length, lastFrom, lastYours, working, stage, detail, streamed, finishing, p.followKey, p.chatId])
  return (
    <section
      className={`${p.className ?? 'write__pane write__pane--chat'} ${p.shown ? 'is-shown' : ''}`}
      aria-label="Chat"
      onDragOver={(e) => { if (!p.filesOnlyDrop || e.dataTransfer.types.includes('Files')) e.preventDefault() }}
      onDrop={(e) => { if (p.filesOnlyDrop && e.dataTransfer.files.length === 0) return; e.preventDefault(); e.stopPropagation(); const files = Array.from(e.dataTransfer.files); if (files.length > 0) p.onDropFiles?.(files) }}
    >
      <header className="write__chathead">
        <h2 className="write__panehead">{p.title ?? 'Chat'}{p.subtitle && <small className="write__panesub">{p.subtitle}</small>}</h2>
        {p.modelSlot ?? (p.onModel && <ModelPicker label="Model for the chat" value={p.model ?? ''} suggestions={p.suggestions ?? []} onChange={p.onModel} placeholder={CLI_DEFAULT_LABEL} />)}
        {p.head}
        {p.onClose && <IconButton label="Close the chat" icon="close" className="write__chatclose" onClick={p.onClose} />}
      </header>
      <ul key={p.chatId} className="write__chat" aria-live="polite" ref={list} onScroll={(e) => { const el = e.currentTarget; atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60 }}>
        {p.lines.map((l) => (
          <li key={l.key ?? l.id} className={`write__line write__line--${l.from}${l.record ? ' write__line--record' : ''}${l.bare ? ' write__line--bare' : ''}`} title={l.record ? RECORD_HINT : undefined}>
            {l.node ?? (isAnswer(l) ? <Markdown text={l.text} links="shown" keepLines /> : <LineText text={l.text} answer={l.from === 'aielia'} />)}
            {l.extra}
            {l.id === lastYours && p.onResend && !p.busy && !working && (
              <IconButton label="Send again: this message and the replies after it leave the chat (if the reply changed the article, it is put back as it was before; the present text is kept in History)" icon="restore" className="write__resend" onClick={p.onResend} />
            )}
            {l.action && p.onLineAction && <button type="button" className="write__link" onClick={() => p.onLineAction?.(l.action!.id)}>{l.action.label}</button>}
            {l.usage && <div className="write__lineusage" title="Tokens, time and cost of this request">{l.usage}</div>}
            {l.from === 'aielia' && l.model !== undefined && (
              <div className="write__linemeta">
                <span className="write__linemodel" title="The model that wrote this">{modelLabel(l.model)}</span>
              </div>
            )}
          </li>
        ))}
        {p.progress && <WorkTicker progress={p.progress} onStop={p.onStop} onStopByKeyboard={p.onStopByKeyboard} />}
        {p.afterLines}
        {p.lines.length === 0 && !p.progress && !p.afterLines && <li className="write__muted">{p.empty ?? p.emptyText ?? 'Talk to Aielia.'}</li>}
      </ul>
      {p.toolbar}
      <div className={`write__compose${p.progress && !p.progress.finishing ? ' is-working' : ''}`} data-popup-over>
        <textarea
          ref={p.inputRef}
          disabled={p.inputDisabled}
          onPaste={p.onInputPaste}
          aria-label={p.inputLabel ?? 'Message'}
          value={p.input}
          rows={p.inputRows ?? 3}
          onChange={(e) => p.onInput(e.target.value)}
          onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (p.onInputKeyDown?.(e)) return; if (e.key === 'Escape' && p.progress && !p.progress.finishing) { e.preventDefault(); p.onStop?.() } else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (canSend) p.onSend() } }}
          placeholder={p.inputPlaceholder ?? 'Message Aielia. Enter sends, Shift+Enter starts a new line.'}
        />
        <div className="write__composebar">
          {p.leading}
          {p.mode && (
            <label className="write__switch2" title={p.mode.hints?.[p.mode.value]}>
              <select aria-label="When I ask for a change" title={p.mode.hints?.[p.mode.value]} value={p.mode.value} onChange={(e) => p.mode?.onChange(e.target.value)}>
                {p.mode.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>
          )}
          {p.mode?.help}
          <DictationButton value={p.input} onText={p.onInput} disabled={p.inputDisabled} />
          {!p.hideSend && <button type="button" className={`${p.sendLabel ? '' : 'write__iconbtn '}write__send${p.progress && !p.progress.finishing ? ' is-working' : ''}`} aria-label={p.sendLabel ? undefined : 'Send'} title={p.sendLabel ? undefined : 'Send'} onClick={p.onSend} disabled={!canSend}>{p.sendLabel ?? <Icon d={ICON_PATHS.write} />}</button>}
        </div>
      </div>
      {p.spend}
      {p.footer}
      <p className="write__disclaimer">
        {AI_DISCLOSURE}{' '}
        <a href={TERMS_URL} target="_blank" rel="noreferrer">Terms</a> · <a href={PRIVACY_URL} target="_blank" rel="noreferrer">Privacy</a>
      </p>
    </section>
  )
}

/**
 * What Aielia is doing while a model call runs: a pulse, the stage in a sentence that fades into the next one, the finer step under it,
 * the checklist for the kind of job, and a running time once it has gone on a few seconds. It is the last line of the chat and is gone
 * when the answer arrives, so only the result stays.
 */
function WorkTicker({ progress, onStop, onStopByKeyboard }: { progress: WorkProgress; onStop?: () => void; onStopByKeyboard?: () => void }): React.JSX.Element {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const plan = progress.plan ?? workPlan(progress.kind, progress.label)
  const items = checklistAt(plan, progress.finishing ? plan.steps.length : progress.stage)
  const sentence = progress.finishing ? 'Done.' : progress.stopping ? 'Stopping after this step…' : stageSentence(plan, progress.stage) ?? `${progress.label}…`
  const elapsed = progress.finishing ? undefined : elapsedText(now - progress.startedAt)
  const long = !progress.finishing && !progress.stopping && now - progress.startedAt > 20000 && progress.streamed === undefined
  const [done, total] = progress.count ?? [0, 0]
  return (
    <li className={`write__line write__line--aielia write__line--progress write__work${progress.finishing ? ' is-finishing' : ''}`} role="status">
      {sentence !== `${progress.label}…` && <div className="write__worklabel">{progress.label}</div>}
      <div className="write__workhead">
        <span className="write__pulse" aria-hidden="true"><i /><i /><i /></span>
        <span key={sentence} className="write__worksentence">{sentence}</span>
        {elapsed && <span className="write__workelapsed" aria-hidden="true" title="How long this has been running">{elapsed}</span>}
        {onStop && !progress.finishing && !progress.stopping && <button type="button" className="write__stop" title="Stop after the step it is on (Esc)" onClick={(e) => {
          // By keyboard, the message box is where to go on: the button goes.
          if (e.detail === 0) { e.currentTarget.closest('section')?.querySelector('textarea')?.focus(); onStopByKeyboard?.() }
          onStop()
        }}>Stop</button>}
      </div>
      {progress.detail && <div className="write__workdetail" key={progress.detail}>{progress.detail}</div>}
      {progress.usually && !progress.finishing && <div className="write__workdetail">{progress.usually}</div>}
      {total > 0 && (
        <div className="write__count">
          <div className="write__countbar" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}><div style={{ width: `${Math.min(100, (done / total) * 100)}%` }} /></div>
          <span>{done} of {total} done</span>
        </div>
      )}
      {progress.results && progress.results.length > 0 && (
        <ul className="write__results" aria-label="Checked so far">
          {progress.results.map((r, i) => <li key={`${i}-${r.text}`} className={`is-${r.tone}`}>{r.text}</li>)}
        </ul>
      )}
      {items.length > 1 && (
        <ol className="write__checklist" aria-label="Steps">
          {items.map((it) => <li key={it.text} className={`is-${it.state}`}><span className="write__tick" aria-hidden="true">{it.state === 'done' ? '✓' : ''}</span>{it.text}</li>)}
        </ol>
      )}
      {progress.streamed && <div className="write__stream" aria-hidden="true">{progress.streamed}</div>}
      {long && <div className="write__workdetail">{progress.longNote ?? 'This one takes a while. You can keep working in the meantime.'}</div>}
    </li>
  )
}
