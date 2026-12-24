import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { EmailLayout } from './EmailLayout'

const KEY = 'aielia-email-layout'
const original = window.matchMedia
const width = (px: number): void => {
  window.matchMedia = ((q: string) => ({ matches: Number(/min-width: (\d+)px/.exec(q)?.[1] ?? Infinity) <= px, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
  Object.defineProperty(window, 'innerWidth', { value: px, configurable: true })
}
const layout = () => <EmailLayout folders={<p>folders</p>} list={<p>list</p>} reader={<p>reader</p>} />
const listEl = (): HTMLElement => document.querySelector('.email__list') as HTMLElement

beforeEach(() => { localStorage.clear(); width(1700) })
afterEach(() => { cleanup(); localStorage.clear(); window.matchMedia = original })

describe('the list and reader split', () => {
  it('the keyboard moves the handle, the size is remembered, and a double-click puts it back', () => {
    render(layout())
    const handle = screen.getByRole('separator', { name: 'Message list width' })
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    expect(listEl().style.width).toMatch(/px$/)
    expect(JSON.parse(localStorage.getItem(KEY)!).list).toBeGreaterThan(0)
    fireEvent.doubleClick(handle)
    expect(listEl().style.width).toBe('')
    expect(JSON.parse(localStorage.getItem(KEY)!).list).toBeUndefined()
  })
  it('starts from the size saved last time, and ignores a garbled record', () => {
    localStorage.setItem(KEY, JSON.stringify({ list: 512 }))
    render(layout())
    expect(listEl().style.width).toBe('512px')
    cleanup()
    localStorage.setItem(KEY, '{not json')
    render(layout())
    expect(listEl().style.width).toBe('')
  })
  it('a phone has no handles: the panes are not side by side there', () => {
    width(390)
    render(layout())
    expect(screen.queryAllByRole('separator')).toHaveLength(0)
  })
})
