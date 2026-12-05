import { describe, expect, it } from 'vitest'
import {
  declaredStyle, isHiddenStyle, isRemoteSource, linkMismatch, linkTarget, mailFrameDocument, mailLinkMarkup, plainTextAsMailHtml, safePadding, safeSize,
  safeStyleText, senderMismatch, shownHost, styleProperties,
} from './mail-html-rules'

const style = (tag: string, s: string, extra: Partial<{ align: string; bgcolor: string; colorAttribute: string }> = {}) =>
  safeStyleText({ tag, style: s, align: '', bgcolor: '', colorAttribute: '', ...extra })

describe('mail html rules', () => {
  it('keeps harmless formatting and drops the rest', () => {
    expect(style('p', 'color: #FF0000; font-weight:bold; position:absolute; background:url(x)')).toBe('color:#ff0000;font-weight:bold')
    expect(style('p', 'font-size: 2px; padding: 4px 8px; margin:-9px')).toBe('padding:4px 8px')
    expect(style('script', 'color:red')).toBe('')
    expect(style('td', '', { align: 'Center', bgcolor: '#eee' })).toBe('text-align:center;background-color:#eee')
    expect(style('font', '', { colorAttribute: 'red' })).toBe('color:red')
  })
  it('checks sizes and padding', () => {
    expect(safeSize('12px')).toBe(true)
    expect(safeSize('7px')).toBe(false)
    expect(safePadding('0 4px')).toBe(true)
    expect(safePadding('61px')).toBe(false)
  })
  it('reads style text', () => {
    expect(styleProperties('Color : Red ; x')).toEqual({ color: 'red' })
    expect(declaredStyle('padding: 4px   8px; color: rgb( 1 , 2 , 3 )')).toEqual({ padding: '4px 8px', color: 'rgb(1,2,3)' })
  })
  it('finds hidden text', () => {
    const base = { hiddenAttribute: false, isFont: false, colorAttribute: '', background: () => 'white' }
    expect(isHiddenStyle({ ...base, props: { display: 'none' } })).toBe(true)
    expect(isHiddenStyle({ ...base, props: { color: '#fff' } })).toBe(true)
    expect(isHiddenStyle({ ...base, props: { color: 'red' } })).toBe(false)
    expect(isHiddenStyle({ ...base, props: {}, isFont: true, colorAttribute: 'white' })).toBe(true)
  })
  it('keeps only safe link targets and flags a host mismatch', () => {
    expect(linkTarget(' https://a.com/x ')).toBe('https://a.com/x')
    expect(linkTarget('javascript:alert(1)')).toBeUndefined()
    expect(linkTarget('/relative')).toBeUndefined()
    expect(shownHost('https://www.Bank.com/login')).toBe('bank.com')
    expect(linkMismatch('bank.com', 'https://evil.example/x')).toBe(true)
    expect(linkMismatch('click here', 'https://evil.example/x')).toBe(false)
    expect(isRemoteSource('//x.com/a.png')).toBe(true)
  })
  it('builds the frame and link markup', () => {
    expect(mailLinkMarkup('t', 'https://a.com/?x=1&y=2', true)).toBe('<span class="mail-link mail-link--mismatch">t <small class="mail-link__dest">(https://a.com/?x=1&amp;y=2)</small></span>')
    expect(mailFrameDocument('<p>x</p>', false)).toContain("img-src data:;")
    expect(mailFrameDocument('<p>x</p>', true)).toContain("img-src data: https:;")
    expect(plainTextAsMailHtml('a<b')).toContain('a&lt;b')
  })
  it('finds a display name that shows another address', () => {
    expect(senderMismatch({ name: 'boss@corp.com', address: 'x@evil.com' }).mismatch).toBe(true)
    expect(senderMismatch({ name: 'Boss', address: 'x@evil.com' }).mismatch).toBe(false)
    expect(senderMismatch({ address: 'x@evil.com' }).mismatch).toBe(false)
  })
})
