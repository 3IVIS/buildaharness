import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react'
import { EmailLayout } from './EmailLayout'
import { layoutFor, readerPlacement, clampChat, CHAT_DEFAULT } from './email-layout'

const original = window.matchMedia
const width = (px: number): void => {
  window.matchMedia = ((q: string) => ({ matches: Number(/min-width: (\d+)px/.exec(q)?.[1] ?? Infinity) <= px, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
  Object.defineProperty(window, 'innerWidth', { value: px, configurable: true })
}
afterEach(() => { cleanup(); localStorage.clear(); window.matchMedia = original })

const chat = { lines: [], input: '', onInput: () => undefined, onSend: () => undefined, busy: false, title: 'Aielia', inputLabel: 'Ask Aielia' }
const parts = { folders: <p>FOLDERS</p>, list: <p>LIST</p>, reader: <p>READER</p>, todo: <button type="button" className="email-todo__title">OPEN THIS</button>, chat }
const rail = (): HTMLElement => screen.getByRole('navigation', { name: 'Panels' })
const tab = (name: string): HTMLElement => within(rail()).getByRole('button', { name })
const hiddenOf = (el: HTMLElement): boolean => !!el.closest('[hidden]')

describe('layout modes', () => {
  it('uses Write breakpoints', () => {
    expect(layoutFor(639)).toBe('phone')
    expect(layoutFor(640)).toBe('tablet')
    expect(layoutFor(959)).toBe('tablet')
    expect(layoutFor(960)).toBe('desktop')
  })
  it('puts the reader beside the list when there is room, below it when narrow, in place of it on a phone', () => {
    expect(readerPlacement('desktop', 1600, CHAT_DEFAULT, false)).toBe('beside')
    expect(readerPlacement('desktop', 1000, CHAT_DEFAULT, false)).toBe('below')
    expect(readerPlacement('tablet', 800, CHAT_DEFAULT, false)).toBe('beside')
    expect(readerPlacement('tablet', 700, CHAT_DEFAULT, false)).toBe('below')
    expect(readerPlacement('phone', 400, CHAT_DEFAULT, false)).toBe('replace')
  })
  it('keeps the column width in its limits', () => {
    expect(clampChat(100)).toBe(260)
    expect(clampChat(9000)).toBe(640)
    expect(clampChat(500, 400)).toBe(400)
  })
})

describe('on the shared app frame', () => {
  it('has the header, a rail of Folders, To do and Aielia, the mail and the shared chat pane', () => {
    width(1280)
    render(<EmailLayout {...parts} todoCount={3} />)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Email')
    expect(within(rail()).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Email', 'Folders', 'To do, 3 open', 'Aielia'])
    expect(tab('To do, 3 open').textContent).toContain('3')
    expect(screen.getByText('LIST')).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Ask Aielia' })).toBeTruthy()
    expect(screen.queryByText('FOLDERS')).toBeNull()
    fireEvent.click(tab('Folders'))
    expect(screen.getByText('FOLDERS')).toBeTruthy()
  })
  it('a desktop keeps the panel open when something in it is picked', () => {
    width(1280)
    render(<EmailLayout {...parts} />)
    fireEvent.click(tab('To do'))
    fireEvent.click(screen.getByText('OPEN THIS'))
    expect(screen.getByText('OPEN THIS')).toBeTruthy()
  })
  it.each([390, 768])('at %i px the panel gives way to the mail when something in it is picked', (px) => {
    width(px)
    render(<EmailLayout {...parts} />)
    fireEvent.click(tab('To do'))
    fireEvent.click(screen.getByText('OPEN THIS'))
    expect(screen.queryByText('OPEN THIS')).toBeNull()
    fireEvent.click(tab('Folders'))
    fireEvent.click(screen.getByText('FOLDERS'))
    expect(screen.queryByText('FOLDERS')).toBeNull()
  })
  it('on a phone an open message takes the list’s place, with a way back', () => {
    width(390)
    let back = 0
    render(<EmailLayout {...parts} readerOpen onBack={() => { back++ }} />)
    expect(hiddenOf(screen.getByText('LIST'))).toBe(true)
    expect(hiddenOf(screen.getByText('READER'))).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Back to the list' }))
    expect(back).toBe(1)
  })
})
