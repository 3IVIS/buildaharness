import { useRef, useState } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { parseAttachedMessage, type RiskLevel, type AssistantTurnResult } from '@buildaharness/aielia'
import { AttachmentChips } from './Attachments'
import { Icon, ICON_PATHS } from '../shared-ui/icons'

// A <table> laid out at its natural (often wider-than-bubble) width needs its own scroll
// container — putting overflow-x directly on the <table> element instead breaks browsers'
// table column-width algorithm (columns render collapsed/skewed rather than content-sized).
function CodeBlock({ children }: { children?: React.ReactNode }): React.JSX.Element {
  const preRef = useRef<HTMLPreElement>(null)
  const [copied, setCopied] = useState(false)
  // react-markdown renders a fenced block as <pre><code class="language-x">; the label comes from that class.
  const codeChild = Array.isArray(children) ? children[0] : children
  const className = (codeChild as { props?: { className?: string } } | null)?.props?.className ?? ''
  const language = /language-(\S+)/.exec(className)?.[1]

  async function handleCopy(): Promise<void> {
    await navigator.clipboard.writeText(preRef.current?.textContent ?? '')
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div className="bubble__code">
      <div className="bubble__code-bar">
        <span className="bubble__code-lang">{language ?? 'code'}</span>
        <button type="button" className="bubble__code-copy" onClick={handleCopy} aria-label="Copy code">
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre ref={preRef}>{children}</pre>
    </div>
  )
}

const MARKDOWN_COMPONENTS: Components = {
  table: ({ children }) => <div className="bubble__table-scroll"><table>{children}</table></div>,
  // Assistant replies can echo attacker-controlled text from fetched pages/files. An auto-loading
  // <img> would let injected markdown exfiltrate conversation data through its URL query string with
  // no click, so images are never fetched — shown as inert text instead.
  img: ({ src, alt }) => <span className="bubble__blocked-image">[image not loaded{alt ? `: ${alt}` : ''}{typeof src === 'string' && src ? ` (${src})` : ''}]</span>,
  // Never navigate the app window itself (desktop webview) away from the app.
  a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer nofollow">{children}</a>,
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
}

interface Props {
  role: 'user' | 'assistant' | 'error'
  content: string
  riskLevel?: RiskLevel
  /**
   * Which proposer drove this turn (see AssistantTurnResult.proposerKind). Rendered only as a
   * hidden `data-testid="proposer-kind"` element, and only in a dev/E2E build — a test affordance
   * for the internal plan phase B1's flag-OFF-vs-ON parity assertions, never a
   * user-facing or documented public surface.
   */
  proposerKind?: AssistantTurnResult['proposerKind']
  onRetry?: () => void
  /** On a failure a different key, token or address would fix: opens the model set-up. */
  onConnect?: () => void
  /** On the latest message of yours: change it and send it again. */
  onEdit?: () => void
  /** On the latest reply: ask for another one. */
  onRegenerate?: () => void
  /** On a reply: how it was made, and what it drew on. */
  onWhy?: () => void
  onSources?: () => void
  /** On the latest reply, when the exchange has earlier versions. */
  version?: { index: number; count: number; onShow: (index: number) => void }
}

/** Your own message as typed, with the files sent with it shown by name (their text is not repeated on screen). */
function UserContent({ content, plain }: { content: string; plain: boolean }): React.JSX.Element {
  const message = plain ? { text: content, files: [] } : parseAttachedMessage(content)
  return (
    <>
      {message.text && <div className="bubble__content">{message.text}</div>}
      <AttachmentChips files={message.files} />
    </>
  )
}

/** True in `vite dev`, an explicit `VITE_E2E=1` preview build, or under the test runner — never a production bundle. */
const SHOW_E2E_AFFORDANCES = import.meta.env.DEV || import.meta.env.MODE === 'test' || import.meta.env.VITE_E2E === '1'

// A bubble is just the message. The explanation of a turn (/why, /layers, /sources, /steps, /plan) is
// shown only when the user asks for it, the same as in the CLI — see ExplainBubble and run-explain.ts.
export function ChatMessageBubble({ role, content, riskLevel, proposerKind, onRetry, onConnect, onEdit, onRegenerate, onWhy, onSources, version }: Props): React.JSX.Element {
  const [copied, setCopied] = useState(false)

  async function handleCopy(): Promise<void> {
    await navigator.clipboard.writeText(content)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div className={`bubble bubble--${role}`}>
      {SHOW_E2E_AFFORDANCES && proposerKind && (
        <span data-testid="proposer-kind" hidden>{proposerKind}</span>
      )}
      <div className="bubble__actions">
        {onEdit && <button type="button" className="bubble__action" onClick={onEdit} aria-label="Edit and send again" title="Edit and send again">✎</button>}
        {onRegenerate && <button type="button" className="bubble__action" onClick={onRegenerate} aria-label="Regenerate reply" title="Regenerate reply">↻</button>}
        {onWhy && <button type="button" className="bubble__action" onClick={onWhy} aria-label="Why this answer" title="Why this answer"><Icon d={ICON_PATHS.why} size={16} /></button>}
        {onSources && <button type="button" className="bubble__action" onClick={onSources} aria-label="Sources" title="Sources"><Icon d={ICON_PATHS.source} size={16} /></button>}
        <button type="button" className="bubble__copy" onClick={handleCopy} aria-label="Copy message">
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <div className="bubble__role">
        {role === 'user' ? 'You' : role === 'assistant' ? 'Aielia' : 'Error'}
        {/* LOW is the common case — rendering nothing for it keeps the badge meaningful when it appears. */}
        {riskLevel && riskLevel !== 'LOW' && (
          <span className={`risk-badge risk-badge--${riskLevel.toLowerCase()}`}>{riskLevel}</span>
        )}
      </div>
      {/* Only assistant replies are markdown — a user's own typed text and our own fixed error copy are shown verbatim. */}
      {role === 'assistant' ? (
        <div className="bubble__content bubble__content--markdown">
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={MARKDOWN_COMPONENTS}>
            {content}
          </ReactMarkdown>
        </div>
      ) : (
        <UserContent content={content} plain={role !== 'user'} />
      )}
      {version && (
        <div className="bubble__versions">
          <button type="button" aria-label="Previous version" title="Previous version" disabled={version.index === 0} onClick={() => version.onShow(version.index - 1)}>‹</button>
          <span aria-label={`Version ${version.index + 1} of ${version.count}`}>{version.index + 1}/{version.count}</span>
          <button type="button" aria-label="Next version" title="Next version" disabled={version.index === version.count - 1} onClick={() => version.onShow(version.index + 1)}>›</button>
        </div>
      )}
      {onConnect && (
        <button type="button" className="bubble__connect" onClick={onConnect}>Connect a model</button>
      )}
      {onRetry && (
        <button type="button" className="bubble__retry" onClick={onRetry}>Retry</button>
      )}
    </div>
  )
}

/** The answer to /why, /layers, /sources, /steps or /plan: the same lines the CLI prints (run-explain.ts), as plain text under the command that asked for them. */
export function ExplainBubble({ command, lines }: { command: string; lines: string[] }): React.JSX.Element {
  return (
    <div className="bubble bubble--assistant bubble--explain" data-testid="explain-bubble">
      <div className="bubble__role">{command}</div>
      <pre className="bubble__explain">{lines.join('\n')}</pre>
    </div>
  )
}
