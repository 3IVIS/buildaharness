import { useRef, useState } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { NAME_CLOSE, NAME_OPEN } from '@buildaharness/aielia'
import './markdown.css'

/**
 * A reply in Markdown, shown safely. A reply can echo text from fetched pages, files and mail, so nothing in it loads by itself: an image is
 * never fetched (an image address could carry conversation data out with no click) and raw HTML is shown as text. `links`: 'open' makes a
 * link open in another tab, never in the app's own window; 'shown' leaves it unclickable with its address written out.
 */
export function Markdown({ text, links, keepLines, className }: { text: string; links: 'open' | 'shown'; /** Each line of the text stays a line of its own (a chat column). */ keepLines?: boolean; className?: string }): React.JSX.Element {
  return (
    <div className={className ? `md ${className}` : 'md'}>
      <ReactMarkdown remarkPlugins={keepLines ? [remarkGfm, remarkLines] : [remarkGfm]} components={links === 'open' ? OPENED : SHOWN}>{text}</ReactMarkdown>
    </div>
  )
}

// A <table> laid out at its natural (often wider-than-bubble) width needs its own scroll container: overflow-x on the <table> itself
// breaks browsers' column-width algorithm.
function CodeBlock({ children }: { children?: React.ReactNode }): React.JSX.Element {
  const preRef = useRef<HTMLPreElement>(null)
  const [copied, setCopied] = useState(false)
  // react-markdown renders a fenced block as <pre><code class="language-x">; the label comes from that class.
  const codeChild = Array.isArray(children) ? children[0] : children
  const className = (codeChild as { props?: { className?: string } } | null)?.props?.className ?? ''
  const language = /language-(\S+)/.exec(className)?.[1]

  const [failed, setFailed] = useState(false)

  async function handleCopy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(preRef.current?.textContent ?? '')
    } catch (error) {
      console.error('[could not copy]', error)
      setFailed(true)
      setTimeout(() => setFailed(false), 4000)
      return
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div className="bubble__code">
      <div className="bubble__code-bar">
        <span className="bubble__code-lang">{language ?? 'code'}</span>
        <button type="button" className="bubble__code-copy" onClick={handleCopy} aria-label="Copy code">
          {failed ? 'Could not copy' : copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre ref={preRef}>{children}</pre>
    </div>
  )
}

const BASE: Components = {
  table: ({ children }) => <div className="bubble__table-scroll"><table>{children}</table></div>,
  img: ({ src, alt }) => <span className="bubble__blocked-image">[image not loaded{alt ? `: ${alt}` : ''}{typeof src === 'string' && src ? ` (${src})` : ''}]</span>,
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
}

const OPENED: Components = {
  ...BASE,
  a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer nofollow">{children}</a>,
}

const textOf = (node: React.ReactNode): string => (typeof node === 'string' ? node : Array.isArray(node) ? node.map(textOf).join('') : '')

// Where the words shown are the address itself (a bare one in the text), it is written once.
const SHOWN: Components = {
  ...BASE,
  a: ({ href, children }) => {
    const said = textOf(children)
    return <span>{children}{href && href !== said && href !== `mailto:${said}` ? ` (${href})` : ''}</span>
  },
}

/** The parts of the Markdown tree this reads and writes. */
interface Node { type: string; value?: string; children?: Node[]; data?: { hName: string; hProperties: { className: string[] } } }

/** A text node as its lines, with section names (marked by the page) in their own colour. */
function lines(value: string): Node[] {
  return value.split('\n').flatMap((line, i) => {
    const parts = line.split(NAME_OPEN).flatMap((piece, j): Node[] => {
      const end = j === 0 ? -1 : piece.indexOf(NAME_CLOSE)
      if (end < 0) return [{ type: 'text', value: piece }]
      return [
        { type: 'emphasis', data: { hName: 'span', hProperties: { className: ['write__name'] } }, children: [{ type: 'text', value: piece.slice(0, end) }] },
        { type: 'text', value: piece.slice(end + 1) },
      ]
    })
    return i === 0 ? parts : [{ type: 'break' }, ...parts]
  })
}

function remarkLines(): (tree: Node) => void {
  const walk = (node: Node): void => {
    if (!node.children) return
    node.children = node.children.flatMap((child) => {
      if (child.type === 'text') return lines(child.value ?? '')
      walk(child)
      return [child]
    })
  }
  return walk
}
