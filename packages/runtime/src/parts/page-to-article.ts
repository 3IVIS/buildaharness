import { htmlTitle, htmlToMarkdown, looksLikeHtml } from '../web-html'

/**
 * Part: the text of a fetched page or opened file made ready to edit as a document. HTML is turned into Markdown, line endings are
 * normalised, runs of blank lines are cut to one and trailing spaces dropped. The title is the first top-level heading, or (for HTML)
 * the page's own title, or the first short line, or the address's host. Pure.
 */
export function pageToArticle(text: string, address: string): { title: string; markdown: string } {
  const isHtml = looksLikeHtml(text)
  const readable = isHtml ? htmlToMarkdown(text) : text
  const markdown = readable.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  const lines = markdown.split('\n')
  const heading = lines.find((l) => /^# \S/.test(l))?.replace(/^#\s*/, '').trim()
  const first = lines.map((l) => l.replace(/^#+\s*/, '').trim()).find((l) => l.length > 0 && l.length <= 120)
  let host = address
  try {
    host = new URL(address).hostname
  } catch {
    // keep the address as given
  }
  const title = heading && heading.length <= 120 ? heading : (isHtml ? htmlTitle(text) : undefined) ?? first ?? host
  return { title, markdown: markdown ? `${markdown}\n` : '' }
}
