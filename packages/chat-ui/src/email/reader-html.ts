import type { Message } from '@buildaharness/aielia'
import {
  MAIL_ALLOWED_TAGS, MAIL_DROP_WITH_CONTENT, declaredBackground, escapeMailHtml, isHiddenStyle, isRemoteSource, isTrackingImage, linkMismatch, linkTarget, mailFrameDocument,
  mailLinkMarkup, normaliseCss, plainTextAsMailHtml, safeStyleText, senderMismatch as senderMismatchOf, styleProperties,
} from '@buildaharness/runtime'
import type { SenderCheck } from '@buildaharness/runtime'

/**
 * Safe mail HTML (U5). The reader shows mail HTML only inside a sandboxed frame (`sandbox=""`: no scripts, no forms,
 * no same-origin) whose srcdoc is produced here. The sanitiser is an allow-list: unknown elements are unwrapped,
 * every attribute not on the list is dropped (all `on*` handlers; `style` is rebuilt from a strict allow-list of harmless formatting such as colour, weight, alignment and size), remote images are replaced by a
 * placeholder until the user allows them (images that look like tracking need their own yes), and every link target is kept as visible data. Text a human cannot see
 * (zero size, display:none, text colour equal to its background) is removed from what is shown and reported, so the
 * displayed text and any summary built from it match what the reader sees.
 */


// The string rules (allow-lists, formatting checks, link targets, the frame document) are the runtime part `parts.mail_html_rules`; this file keeps the DOM walk.
export interface SanitizedMail {
  /** Complete document for the sandboxed frame's srcdoc. */
  srcdoc: string
  /** Text a person can see. */
  visibleText: string
  /** Text that was in the mail but hidden from view; never shown, never summarised. */
  hiddenText: string[]
  /** Every link: the text shown, the real destination, and whether they disagree. */
  links: Array<{ text: string; href: string; mismatch: boolean }>
  /** Remote images that were blocked (their addresses). */
  blockedImages: string[]
  /** Those among the message's images that look like tracking; allowing images does not load them. */
  trackingImages: string[]
}

export interface SanitizeOptions {
  allowRemoteImages?: boolean
  /** Also load the images that look like tracking; asked for on its own. */
  allowTrackingImages?: boolean
  /** The message's recipients, to spot an image address that carries the reader's own. */
  recipients?: readonly string[]
}

const attr = (el: Element, name: string): string => el.getAttribute(name) ?? ''
const styleProps = (el: Element): Record<string, string> => styleProperties(attr(el, 'style'))

function bgOf(el: Element | null): string {
  for (let e = el; e; e = e.parentElement) {
    const bg = declaredBackground(styleProps(e))
    if (bg) return bg
    const bgcolor = e.getAttribute('bgcolor')
    if (bgcolor) return normaliseCss(bgcolor)
  }
  return 'white'
}

const isHidden = (el: Element): boolean =>
  isHiddenStyle({ hiddenAttribute: el.hasAttribute('hidden'), props: styleProps(el), isFont: el.tagName === 'FONT', colorAttribute: attr(el, 'color'), background: () => bgOf(el) })

export function sanitizeMailHtml(html: string, opts: SanitizeOptions = {}): SanitizedMail {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const hiddenText: string[] = []
  const links: SanitizedMail['links'] = []
  const blockedImages: string[] = []
  const trackingImages: string[] = []
  const visible: string[] = []
  const esc = escapeMailHtml

  const walk = (node: Node, hidden: boolean): string => {
    if (node.nodeType === 3) {
      const t = node.textContent ?? ''
      if (hidden) { if (t.trim()) hiddenText.push(t.trim()) } else visible.push(t)
      return hidden ? '' : esc(t)
    }
    if (node.nodeType !== 1) return ''
    const el = node as Element
    const tag = el.tagName.toLowerCase()
    if (MAIL_DROP_WITH_CONTENT.has(tag)) return ''
    const nowHidden = hidden || isHidden(el)
    const inner = (): string => Array.from(el.childNodes).map((c) => walk(c, nowHidden)).join('')
    if (nowHidden) { inner(); return '' }
    if (!MAIL_ALLOWED_TAGS.has(tag)) return inner()
    if (tag === 'body' || tag === 'html') return inner()
    if (tag === 'br' || tag === 'hr') return `<${tag}>`
    if (tag === 'img') {
      const src = attr(el, 'src')
      const alt = attr(el, 'alt')
      const style = styleProps(el)
      const tracking = isTrackingImage(src, { width: style['width'] ?? attr(el, 'width'), height: style['height'] ?? attr(el, 'height'), ...(opts.recipients ? { recipients: opts.recipients } : {}) })
        || isTrackingImage(src, { width: attr(el, 'width'), height: attr(el, 'height') })
      if (tracking) trackingImages.push(src)
      const remoteOk = (tracking ? opts.allowTrackingImages : opts.allowRemoteImages) && /^https:\/\//i.test(src)
      if (remoteOk) return `<img src="${esc(src)}" alt="${esc(alt)}" referrerpolicy="no-referrer">`
      if (isRemoteSource(src) || !src.startsWith('data:image/')) {
        if (src) blockedImages.push(src)
        return `<span class="img-blocked" data-blocked-image>${esc(alt || '[image blocked]')}</span>`
      }
      return `<img src="${esc(src)}" alt="${esc(alt)}">`
    }
    if (tag === 'a') {
      const href = linkTarget(attr(el, 'href'))
      const text = el.textContent ?? ''
      const content = inner()
      if (!href) return content
      const mismatch = linkMismatch(text, href)
      links.push({ text: text.trim(), href, mismatch })
      return mailLinkMarkup(content, href, mismatch)
    }
    const attrs = tag === 'td' || tag === 'th' ? ['colspan', 'rowspan'].filter((a) => el.hasAttribute(a)).map((a) => ` ${a}="${esc(attr(el, a))}"`).join('') : ''
    const style = safeStyleText({ tag, style: attr(el, 'style'), align: attr(el, 'align'), bgcolor: attr(el, 'bgcolor'), colorAttribute: attr(el, 'color') })
    return `<${tag}${attrs}${style ? ` style="${esc(style)}"` : ''}>${inner()}</${tag}>`
  }

  const body = walk(doc.documentElement, false)
  return { srcdoc: mailFrameDocument(body, !!(opts.allowRemoteImages || opts.allowTrackingImages)), visibleText: visible.join('').replace(/\s+/g, ' ').trim(), hiddenText, links, blockedImages, trackingImages }
}

/** Plain-text bodies: escaped, shown pre-wrapped, link destinations listed from the shared mismatch finder's rules. */
export function sanitizeMailText(text: string): SanitizedMail {
  return sanitizeMailHtml(plainTextAsMailHtml(text))
}

export type { SenderCheck }

/** The display name claims an address on another domain than the real one. */
export function senderMismatch(from: Message['from']): SenderCheck {
  return senderMismatchOf(from)
}
