/**
 * The string rules of the safe mail HTML reader (U5): which elements are kept, which formatting is harmless, which link
 * targets are kept, when text is hidden, how a link is shown and how the sandboxed frame's document is assembled. Every
 * function takes strings (or the style text an element carried) and returns strings or booleans. The DOM walk that reads
 * elements and calls these stays the app's. The reader's sanitiser is a safety path: the allow-lists here are the
 * allow-lists, and a value that does not match a strict pattern is dropped.
 */

export const MAIL_ALLOWED_TAGS: ReadonlySet<string> = new Set([
  'a', 'abbr', 'b', 'blockquote', 'br', 'caption', 'code', 'dd', 'div', 'dl', 'dt', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr',
  'i', 'img', 'li', 'ol', 'p', 'pre', 'q', 's', 'small', 'span', 'strong', 'sub', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th',
  'thead', 'tr', 'u', 'ul', 'body', 'html', 'center', 'font',
])
export const MAIL_DROP_WITH_CONTENT: ReadonlySet<string> = new Set(['script', 'style', 'iframe', 'object', 'embed', 'noscript', 'template', 'svg', 'math', 'form', 'head', 'title', 'link', 'meta', 'base', 'audio', 'video', 'canvas', 'applet', 'frame', 'frameset'])
export const MAIL_PRESENTATIONAL: ReadonlySet<string> = new Set(['div', 'p', 'span', 'td', 'th', 'tr', 'table', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'ul', 'ol', 'blockquote', 'center', 'font', 'b', 'strong', 'i', 'em', 'u'])

const WHITE = new Set(['white', '#fff', '#ffffff', 'rgb(255,255,255)'])

/** Lower-cased with every space removed. */
export const normaliseCss = (s: string): string => s.toLowerCase().replace(/\s+/g, '')

/** The properties of a style attribute, names lower-cased, values with every space removed (for hidden-text checks). */
export function styleProperties(style: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of style.split(';')) {
    const i = part.indexOf(':')
    if (i > 0) out[part.slice(0, i).trim().toLowerCase()] = normaliseCss(part.slice(i + 1))
  }
  return out
}

/** The background an element's own style declares, or undefined. */
export function declaredBackground(props: Record<string, string>): string | undefined {
  return props['background-color'] ?? (props['background'] && !props['background'].includes('url(') ? props['background'] : undefined)
}

export interface HiddenInput {
  hiddenAttribute: boolean
  props: Record<string, string>
  isFont: boolean
  /** The element's `color` attribute (a font element's text colour). */
  colorAttribute: string
  /** The background the element is drawn on; read only when a text colour is set. */
  background: () => string
}

/** Whether a person cannot see the element's text: display none, zero size, transparent, text colour equal to its background. */
export function isHiddenStyle(i: HiddenInput): boolean {
  if (i.hiddenAttribute) return true
  const s = i.props
  if (s['display'] === 'none' || s['visibility'] === 'hidden' || s['visibility'] === 'collapse') return true
  if (s['opacity'] !== undefined && parseFloat(s['opacity']) === 0) return true
  const fs = s['font-size']
  if (fs !== undefined && /^0(\.0+)?(px|pt|em|rem|%)?$/.test(fs)) return true
  if (s['max-height'] === '0' || s['max-height'] === '0px') return true
  if ((s['width'] === '0' || s['width'] === '0px') && (s['height'] === '0' || s['height'] === '0px')) return true
  if (s['text-indent'] !== undefined && /^-\d{3,}/.test(s['text-indent'])) return true
  const color = s['color'] ?? (i.isFont ? normaliseCss(i.colorAttribute) : undefined)
  if (color) {
    const bg = i.background()
    if (color === bg || (WHITE.has(color) && WHITE.has(bg))) return true
  }
  return false
}

// ---- Basic formatting that is safe to keep. Every value is checked against a strict pattern; anything else is dropped (no url(), no position, no
// negative margins, no huge text). The frame has no scripts and a CSP that loads nothing, so this only changes how the mail looks.
const COLOR_VALUE = /^(#[0-9a-f]{3,8}|rgba?\(\d{1,3},\d{1,3},\d{1,3}(,(0|1|0?\.\d+))?\)|[a-z]{3,20})$/
export const isSafeColour = (v: string): boolean => COLOR_VALUE.test(v)
const num = (v: string, unit: string): number | undefined => { const m = new RegExp(`^(\\d+(?:\\.\\d+)?)${unit}$`).exec(v); return m ? Number(m[1]) : undefined }
export function safeSize(v: string): boolean {
  const px = num(v, 'px'), pt = num(v, 'pt'), em = num(v, 'em') ?? num(v, 'rem'), pc = num(v, '%')
  return (px !== undefined && px >= 8 && px <= 48) || (pt !== undefined && pt >= 6 && pt <= 36) || (em !== undefined && em >= 0.6 && em <= 3) || (pc !== undefined && pc >= 60 && pc <= 300)
}
export function safePadding(v: string): boolean {
  const parts = v.split(/\s+/)
  return parts.length >= 1 && parts.length <= 4 && parts.every((p) => p === '0' || (num(p, 'px') !== undefined && num(p, 'px')! <= 60))
}
export const MAIL_STYLE_RULES: Record<string, (v: string) => boolean> = {
  color: (v) => COLOR_VALUE.test(v),
  'background-color': (v) => COLOR_VALUE.test(v),
  'font-weight': (v) => /^(normal|bold|bolder|lighter|[1-9]00)$/.test(v),
  'font-style': (v) => /^(normal|italic|oblique)$/.test(v),
  'text-decoration': (v) => /^(none|underline|line-through)$/.test(v),
  'text-align': (v) => /^(left|right|center|justify)$/.test(v),
  'text-transform': (v) => /^(none|uppercase|lowercase|capitalize)$/.test(v),
  'vertical-align': (v) => /^(top|middle|bottom|baseline)$/.test(v),
  'font-size': safeSize,
  'line-height': (v) => (/^\d+(\.\d+)?$/.test(v) && Number(v) >= 1 && Number(v) <= 3) || (num(v, 'px') !== undefined && num(v, 'px')! <= 60),
  padding: safePadding, 'padding-top': safePadding, 'padding-right': safePadding, 'padding-bottom': safePadding, 'padding-left': safePadding,
}

/** The properties of a style attribute with single spaces between parts ("4px 8px") and none inside brackets ("rgb(1,2,3)"). */
export function declaredStyle(style: string): Record<string, string> {
  const given: Record<string, string> = {}
  for (const part of style.split(';')) {
    const i = part.indexOf(':')
    if (i > 0) given[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim().toLowerCase().replace(/\s+/g, ' ').replace(/\s*,\s*/g, ',').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')')
  }
  return given
}

export interface SafeStyleInput {
  tag: string
  /** The element's style attribute ('' when none). */
  style: string
  /** The element's `align`, `bgcolor` and (font only) `color` attributes ('' when none). */
  align: string
  bgcolor: string
  colorAttribute: string
}

/** The formatting of one element that is safe to show, as a style attribute value ('' when there is none). */
export function safeStyleText(i: SafeStyleInput): string {
  if (!MAIL_PRESENTATIONAL.has(i.tag)) return ''
  const out: string[] = []
  const given = declaredStyle(i.style)
  const bgShort = given['background']
  if (bgShort !== undefined && given['background-color'] === undefined && COLOR_VALUE.test(bgShort)) given['background-color'] = bgShort
  for (const [prop, ok] of Object.entries(MAIL_STYLE_RULES)) { const v = given[prop]; if (v !== undefined && ok(v)) out.push(`${prop}:${v}`) }
  const align = normaliseCss(i.align)
  if (/^(left|right|center|justify)$/.test(align) && given['text-align'] === undefined) out.push(`text-align:${align}`)
  const bg = normaliseCss(i.bgcolor)
  if (bg && COLOR_VALUE.test(bg) && given['background-color'] === undefined) out.push(`background-color:${bg}`)
  const fc = i.tag === 'font' ? normaliseCss(i.colorAttribute) : ''
  if (fc && COLOR_VALUE.test(fc) && given['color'] === undefined) out.push(`color:${fc}`)
  return out.join(';')
}

export const isRemoteSource = (src: string): boolean => /^\s*(https?:)?\/\//i.test(src)
const TINY = /^0*[0-3](\.\d+)?(px)?$/
const TRACKING_SEGMENT = /^(open|opens|track|tracking|pixel|beacon)$/
const TRACKING_HOST = /^(track|tracking|trk|pixel)$/

/** The address as it may be carried inside a URL: as written, or base64 in either alphabet, without padding. */
function addressForms(address: string): string[] {
  const a = address.trim().toLowerCase()
  if (!a.includes('@')) return []
  const b64 = typeof btoa === 'function' && /^[\x20-\x7e]+$/.test(a) ? btoa(a).replace(/=+$/, '') : ''
  return [a, ...(b64 ? [b64.toLowerCase(), b64.replace(/\+/g, '-').replace(/\//g, '_').toLowerCase()] : [])]
}

export interface ImageTraits {
  /** The image's `width` and `height` attributes and its style's width and height ('' or undefined when not set). */
  width?: string | undefined
  height?: string | undefined
  /** The people the message was sent to. */
  recipients?: readonly string[]
}

/**
 * Whether a remote image looks like it is there to report that the mail was opened: drawn too small to see, carrying the reader's
 * address, or served from a path or host named for tracking. It cannot catch every tracker (any remote image tells its server it was
 * fetched), so ordinary images are still asked about too.
 */
export function isTrackingImage(src: string, t: ImageTraits = {}): boolean {
  if (!isRemoteSource(src)) return false
  if ([t.width, t.height].some((v) => v !== undefined && TINY.test(v.trim()))) return true
  let url: URL
  try { url = new URL(src.trim(), 'https://invalid.example/') } catch { return false }
  let text = url.href
  try { text = decodeURIComponent(text) } catch { /* a badly encoded address is read as it is */ }
  const lower = text.toLowerCase()
  if ((t.recipients ?? []).some((r) => addressForms(r).some((form) => lower.includes(form)))) return true
  return TRACKING_HOST.test(url.hostname.split('.')[0] ?? '') || url.pathname.toLowerCase().split('/').some((part) => TRACKING_SEGMENT.test(part.replace(/\.(gif|png|jpe?g|webp)$/, '')))
}
const SAFE_SCHEMES = new Set(['http:', 'https:', 'mailto:', 'tel:'])
/** The link target to keep (trimmed), or undefined for a scheme that is not on the list or a relative or fragment link. */
export function linkTarget(href: string): string | undefined {
  try {
    const u = new URL(href.trim(), 'https://invalid.example/')
    return SAFE_SCHEMES.has(u.protocol) && !/^\s*(\/(?!\/)|#)/.test(href) ? href.trim() : undefined
  } catch {
    return undefined
  }
}
export const hostOf = (s: string): string => {
  try { return new URL(s).hostname.toLowerCase().replace(/^www\./, '') } catch { return '' }
}
/** The host the link text claims to point at ('' when the text is not an address). */
export function shownHost(text: string): string {
  const t = text.trim().replace(/^https?:\/\//i, '').split(/[/?#\s]/)[0]?.toLowerCase() ?? ''
  return t.includes('.') ? t.replace(/^www\./, '') : ''
}
/** Whether the text of a link names another host than the real destination. */
export function linkMismatch(text: string, href: string): boolean {
  const sh = shownHost(text)
  const th = hostOf(href)
  return !!sh && !!th && sh !== th
}

export const escapeMailHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** A link as text: no href is emitted (the frame cannot navigate); the destination is shown next to the link text. */
export function mailLinkMarkup(contentHtml: string, href: string, mismatch: boolean): string {
  return `<span class="mail-link${mismatch ? ' mail-link--mismatch' : ''}">${contentHtml} <small class="mail-link__dest">(${escapeMailHtml(href)})</small></span>`
}

/** The complete document for the sandboxed frame: a CSP that loads nothing (images only as data:, https: when allowed). */
export function mailFrameDocument(bodyHtml: string, allowRemoteImages: boolean): string {
  return (
    `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:${allowRemoteImages ? ' https:' : ''}; style-src 'unsafe-inline'">` +
    `<style>body{font:15px/1.55 system-ui,sans-serif;margin:16px;color:#1b1f2e;word-wrap:break-word;overflow-wrap:anywhere}pre{white-space:pre-wrap;font:inherit;margin:0}img{max-width:100%;height:auto}.img-blocked{color:#666;border:1px dashed #999;padding:0 4px}` +
    `.mail-link{text-decoration:underline;color:#06c}.mail-link--mismatch{color:#b00;background:#fee}.mail-link__dest{color:#555}</style></head><body>${bodyHtml}</body></html>`
  )
}

/** A plain-text body as HTML for the sanitiser: escaped and shown pre-wrapped. */
export const plainTextAsMailHtml = (text: string): string => `<pre style="white-space:pre-wrap;font:inherit">${escapeMailHtml(text)}</pre>`

export interface SenderCheck {
  mismatch: boolean
  detail?: string
}

/** The display name claims an address on another domain than the real one. */
export function senderMismatch(from: { name?: string; address: string }): SenderCheck {
  if (!from.name) return { mismatch: false }
  const dom = (a: string): string => a.slice(a.lastIndexOf('@') + 1).toLowerCase()
  for (const raw of from.name.split(/[\s<>()[\],;:"']+/)) {
    const at = raw.indexOf('@')
    if (at > 0 && raw.slice(at + 1).includes('.') && dom(raw) !== dom(from.address)) {
      return { mismatch: true, detail: `The name shows ${raw}, but the mail came from ${from.address}.` }
    }
  }
  return { mismatch: false }
}
