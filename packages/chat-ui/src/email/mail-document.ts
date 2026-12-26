import type { Message } from '@buildaharness/aielia'
import { plainTodoReason } from '@buildaharness/runtime/mail'
import { escapeMarkdownText } from '@buildaharness/runtime'
import { sanitizeMailHtml } from './reader-html'

const who = (a: { name?: string; address: string }): string => (a.name ? `${a.name} <${a.address}>` : a.address)

/** The words of already sanitised HTML, a line for each block. */
function textOf(html: string): string {
  const page = new DOMParser().parseFromString(html, 'text/html')
  page.querySelectorAll('style, script, title').forEach((e) => e.remove())
  page.querySelectorAll('br, p, div, li, tr, h1, h2, h3, h4, h5, h6, blockquote, pre, table, ul, ol').forEach((e) => e.after('\n'))
  return (page.body.textContent ?? '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n')
}

/**
 * A conversation as a document to read (PDF, Word, web page). Mail is someone else's text: every bit of it is escaped, so it cannot become
 * headings or links that hide where they go, and the body is what the reader shows (remote images and hidden text left out).
 */
export function mailDocument(messages: readonly Message[]): { title: string; markdown: string } {
  const sorted = [...messages].sort((a, b) => a.date.localeCompare(b.date))
  const title = sorted[0]?.subject.trim() || '(no subject)'
  const out = [`# ${escapeMarkdownText(title)}`]
  for (const m of sorted) {
    const body = m.htmlBody ? textOf(sanitizeMailHtml(m.htmlBody, { allowRemoteImages: false }).srcdoc) : m.textBody
    const lines = [`From: ${who(m.from)}`, m.to.length ? `To: ${m.to.map(who).join(', ')}` : '', m.cc.length ? `Cc: ${m.cc.map(who).join(', ')}` : '', `Date: ${m.date.slice(0, 16).replace('T', ' ')} UTC`, m.attachments.length ? `Attachments: ${m.attachments.map((a) => a.filename).join(', ')}` : ''].filter(Boolean)
    out.push('', '---', '', escapeMarkdownText(lines.join('\n')), '', escapeMarkdownText(body.trim()))
  }
  return { title, markdown: `${out.join('\n')}\n` }
}

/** The To do list as a document: the groups as on screen, each item with why it is there. */
export function todoDocument(groups: readonly { label: string; items: readonly { title: string; reason: string }[] }[]): string {
  const out = ['# To do']
  for (const g of groups.filter((x) => x.items.length > 0)) {
    out.push('', `## ${g.label}`, '', ...g.items.map((i) => `- ${escapeMarkdownText(i.title).trim()}: ${escapeMarkdownText(plainTodoReason(i.reason)).trim()}`))
  }
  return `${out.join('\n')}\n`
}
