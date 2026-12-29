import { describe, expect, it } from 'vitest'
import { markdownBlocks, exportDocument, markdownToDocx, markdownToClipboardHtml, markdownToHtml, parseMarkdown } from './document-export'

const MD = `# Title & <more>

Some **bold**, *italic*, \`a < b\` and [a link](https://x.test/a_(b)?q=1&r=2) in snake_case_name.

- one
  - nested
- two

1. first
2. second

> quoted

\`\`\`
x = 1  # not a heading
\`\`\`

| a | b |
|---|---|
| 1 | 2 |

[bad](javascript:alert) <script>alert(1)</script>
`

/** Reads a stored (uncompressed) zip back, checking the directory against the entries. */
function unzip(data: Uint8Array): Record<string, string> {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const end = data.length - 22
  expect(v.getUint32(end, true)).toBe(0x06054b50)
  const out: Record<string, string> = {}
  let at = v.getUint32(end + 16, true)
  for (let i = 0; i < v.getUint16(end + 10, true); i++) {
    expect(v.getUint32(at, true)).toBe(0x02014b50)
    const size = v.getUint32(at + 20, true)
    const nameLength = v.getUint16(at + 28, true)
    const local = v.getUint32(at + 42, true)
    const name = new TextDecoder().decode(data.subarray(at + 46, at + 46 + nameLength))
    expect(v.getUint32(local, true)).toBe(0x04034b50)
    expect(v.getUint32(local + 14, true)).toBe(v.getUint32(at + 16, true))
    out[name] = new TextDecoder().decode(data.subarray(local + 30 + nameLength, local + 30 + nameLength + size))
    at += 46 + nameLength
  }
  return out
}

describe('markdownToHtml', () => {
  const html = markdownToHtml(MD, { title: 'T', generator: 'G', aiGenerated: true })
  it('writes the structure and escapes the text', () => {
    expect(html).toContain('<h1>Title &amp; &lt;more&gt;</h1>')
    expect(html).toContain('<strong>bold</strong>, <em>italic</em>, <code>a &lt; b</code>')
    expect(html).toContain('<a href="https://x.test/a_(b)?q=1&amp;r=2">a link</a> in snake_case_name.')
    expect(html).toContain('<li>one\n<ul>\n<li>nested</li>\n</ul>\n</li>')
    expect(html).toContain('<ol>\n<li>first</li>\n<li>second</li>\n</ol>')
    expect(html).toContain('<blockquote>\n<p>quoted</p>\n</blockquote>')
    expect(html).toContain('<pre><code>x = 1  # not a heading</code></pre>')
    expect(html).toContain('<th>a</th><th>b</th>')
    expect(html).toContain('<meta name="ai-generated" content="true">')
  })
  it('passes through no script and no unsafe link', () => {
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('javascript:')
  })
})

describe('markdownToDocx', () => {
  const files = unzip(markdownToDocx(MD, { title: 'T', aiGenerated: true }))
  it('holds well-formed parts Word needs', () => {
    expect(Object.keys(files)).toEqual(expect.arrayContaining(['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/numbering.xml']))
    for (const [name, xml] of Object.entries(files)) expect(new DOMParserLike(xml).balanced, name).toBe(true)
  })
  it('carries headings, lists, the link and the AI mark', () => {
    const doc = files['word/document.xml']
    expect(doc).toContain('<w:pStyle w:val="Heading1"/>')
    expect(doc).toContain('<w:hyperlink r:id="link1">')
    expect(files['word/_rels/document.xml.rels']).toContain('Target="https://x.test/a_(b)?q=1&amp;r=2" TargetMode="External"')
    expect(doc).toContain('<w:numPr>')
    expect(files['docProps/core.xml']).toContain('ai-generated')
  })
  it('drops characters a Word file cannot hold', () => {
    expect(unzip(markdownToDocx('a\u0001b'))['word/document.xml']).toContain('>ab<')
  })
})

/** Tags open and close in order, and no bare `&` or `<` is left in the text. */
class DOMParserLike {
  balanced: boolean
  constructor(xml: string) {
    const stack: string[] = []
    let ok = !/&(?!amp;|lt;|gt;|quot;)/.test(xml)
    const rest = xml.replace(/<\?xml[^>]*\?>/, '').replace(/<(\/?)([\w:.-]+)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>/g, (_m, close, name, _a, self) => {
      if (close) ok = stack.pop() === name && ok
      else if (!self) stack.push(name)
      return ''
    })
    this.balanced = ok && stack.length === 0 && !rest.includes('<')
  }
}

describe('exportDocument', () => {
  it('names the file after the article and keeps the Markdown as written', () => {
    const file = exportDocument('markdown', '# A\n\ntext', { name: 'My: post/1', generator: 'G', aiGenerated: true })
    expect(file.name).toBe('My post 1.md')
    expect(file.data).toBe('# A\n\ntext\n\n<!-- ai-generated: true; generator: G -->\n')
  })
  it('reads an unfinished construct as text', () => {
    expect(parseMarkdown('a ** b [c](')).toEqual([{ type: 'paragraph', content: [{ type: 'text', text: 'a ** b [c](' }] }])
  })
})

describe('preview blocks', () => {
  it('gives each block where it starts, keeping a fence and a spaced list in one block', () => {
    const md = '# Title\n\nFirst.\n\n```\na\n\nb\n```\n\n1. one\n\n2. two\n'
    const blocks = markdownBlocks(md)
    expect(blocks.map((b) => md.slice(b.start, b.start + 5))).toEqual(['# Tit', 'First', '```\na', '1. on'])
    expect(blocks[3].html).toContain('<li>two</li>')
    expect(markdownBlocks('<script>x</script> [a](javascript:alert(1))')[0].html).not.toContain('<script>')
    expect(markdownBlocks('[a](javascript:alert(1))')[0].html).not.toContain('javascript:')
  })
})

describe('markdownToClipboardHtml', () => {
  it('sets no font and uses no rem, so a paste keeps the size of where it lands', () => {
    const html = markdownToClipboardHtml('# Title\n\nText.\n\n- one\n')
    expect(html).not.toMatch(/font|rem\b/)
    expect(html).toContain('<li>one</li>')
  })
})

describe('script links', () => {
  it('drops them when control characters hide the scheme', () => {
    for (const href of ['\x01javascript:alert(1)', '\x08javascript:alert(1)', 'java\x01script:alert(1)', '\x1bdata:text/html,x', 'javascript\x0e:alert(1)', '\ufffejavascript:alert(1)', '<\x01javascript:alert(1)>']) {
      expect(markdownToHtml(`[x](${href})`), JSON.stringify(href)).not.toContain('<a ')
    }
  })
})
