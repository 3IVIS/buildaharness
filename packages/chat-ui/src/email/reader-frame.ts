import { useEffect, useState, type RefObject } from 'react'
import type { SanitizedMail } from './reader-html'

/**
 * How the reader's frame looks and how tall it is. The frame stays `sandbox=""`, so nothing inside it can be measured or run:
 * both are worked out here from the sanitised document, and the only thing added to it is a style block.
 */

/** `ownColours`: the mail sets colours or has pictures, so it keeps the white page it was made for. `fits`: simple enough to estimate its height. */
export function frameTraits(srcdoc: string): { ownColours: boolean; fits: boolean } {
  const body = srcdoc.slice(srcdoc.indexOf('<body>'))
  return { ownColours: /<img\b|style="[^"]*(?:color|background)/.test(body), fits: !/<(?:img|table)\b/.test(body) }
}

const LINE = 24
/** A little wider than the average letter of the frame's 15px type, so the estimate errs on the tall side. */
const LETTER = 7.8

/** Roughly how tall the text is at this width. Too small only means the frame scrolls. */
export function frameHeight(text: string, view: Pick<SanitizedMail, 'srcdoc' | 'links'>, width: number): number {
  const perLine = Math.max(20, Math.floor(((width || 560) - 34) / LETTER))
  const written = text.replace(/\s+$/, '').split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / perLine)), 0)
  const blocks = (view.srcdoc.match(/<(?:p|div|li|h[1-6]|br|blockquote)\b/g) ?? []).length
  const linked = Math.ceil(view.links.reduce((n, l) => n + l.href.length + 3, 0) / perLine)
  // The cap is only a bound on absurd mail: a low one gave long mail a second scrollbar inside the reader's.
  // A heading is larger and has wider margins than a line, and a list has its own.
  const tall = (view.srcdoc.match(/<h[1-3]\b/g) ?? []).length * ((width || 560) < 420 ? 3 : 2) + (view.srcdoc.match(/<(?:ul|ol)\b/g) ?? []).length
  return Math.min(60000, Math.max(72, (written + blocks + linked + tall) * LINE + 36))
}

/**
 * The height of a plain-text mail at this width, measured on a copy of its words laid out here (text only, never mail markup) with the frame
 * document's type. An estimate from letter counts left blank space under long mail. Undefined where nothing can be laid out.
 */
export function plainHeight(text: string, width: number): number | undefined {
  if (!width) return undefined
  const box = document.createElement('div')
  box.setAttribute('aria-hidden', 'true')
  box.style.cssText = `position:absolute;left:-99999px;top:0;visibility:hidden;width:${width - 32}px;font:15px/1.55 system-ui,sans-serif;white-space:pre-wrap;word-wrap:break-word;overflow-wrap:anywhere;letter-spacing:normal;margin:0;padding:0`
  box.textContent = text
  document.body.append(box)
  const tall = box.scrollHeight
  box.remove()
  // The frame document's 16px margins, the frame's border and a pixel or two of rounding.
  return tall > 0 ? Math.max(72, tall + 36) : undefined
}

/** How much of the reading pane a frame takes at least, when nothing can say how long its mail is (tables, pictures). */
const PANE_SHARE = 0.85

/** The least height of such a frame: most of the pane it is read in, kept up to date. */
export function useReadingHeight(ref: RefObject<HTMLElement>): number | undefined {
  const [height, setHeight] = useState<number>()
  useEffect(() => {
    const pane = ref.current?.closest('.email__reader')
    if (!pane) return undefined
    const read = (): void => { if (pane.clientHeight) setHeight(Math.round(pane.clientHeight * PANE_SHARE)) }
    read()
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(read)
    ro.observe(pane)
    return () => ro.disconnect()
  }, [ref])
  return height
}

export interface FrameTheme { text: string; surface: string; muted: string; accent: string }

/** Only plain hex colours are put into the document. */
const HEX = /^#[0-9a-f]{3,8}$/i
const isLight = (hex: string): boolean => {
  const h = hex.length < 6 ? [...hex.slice(1, 4)].map((c) => c + c).join('') : hex.slice(1, 7)
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16))
  return 0.299 * r! + 0.587 * g! + 0.114 * b! > 128
}

function readTheme(el: Element): FrameTheme | undefined {
  const css = getComputedStyle(el)
  const [text, surface, muted, accent] = ['--text', '--surface', '--muted', '--accent'].map((v) => css.getPropertyValue(v).trim())
  // Light text means a dark theme. The light theme needs nothing: the frame's own page is already white.
  return [text, surface, muted, accent].every((c) => HEX.test(c!)) && isLight(text!) ? { text: text!, surface: surface!, muted: muted!, accent: accent! } : undefined
}

/** The dark theme's colours, or nothing in a light one; follows a change of theme. */
export function useFrameTheme(ref: RefObject<Element>): FrameTheme | undefined {
  const [theme, setTheme] = useState<FrameTheme>()
  useEffect(() => {
    const read = (): void => { if (ref.current) setTheme(readTheme(ref.current)) }
    read()
    const seen = new MutationObserver(read)
    seen.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    const system = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: light)') : undefined
    system?.addEventListener?.('change', read)
    return () => { seen.disconnect(); system?.removeEventListener?.('change', read) }
  }, [ref])
  return theme
}

export function useWidth(ref: RefObject<HTMLElement>): number {
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [ref])
  return width
}

export function themeDocument(srcdoc: string, t: FrameTheme): string {
  const style = `<style>:root{color-scheme:dark}html,body{background:${t.surface};color:${t.text}}.mail-link,.mail-link--mismatch{color:${t.accent};background:none}.mail-link--mismatch{text-decoration-style:wavy}.mail-link__dest,.img-blocked{color:${t.muted}}</style>`
  return srcdoc.replace('</head>', () => `${style}</head>`)
}
