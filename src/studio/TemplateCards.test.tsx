import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TemplateCards } from './TemplateCards'
import { toy } from './run-fixture'

afterEach(() => { cleanup(); vi.useRealTimers(); window.location.hash = '' })

const templates = [{ ...toy({ keys: [] }), id: 'a', title: 'App A' }, { ...toy({ keys: [] }), id: 'b', title: 'App B' }]

describe('the template cards', () => {
  it('takes you to the app when you click the card of the app you are already on', () => {
    vi.useFakeTimers()
    render(<><TemplateCards templates={templates} currentId="a" scrollToApp /><h1 id="run-app-title" tabIndex={-1}>App A</h1></>)
    const link = screen.getByRole('link', { name: 'Open App A' })
    expect(link.textContent).toBe('Go to this app')
    const notPrevented = fireEvent.click(link)
    expect(notPrevented).toBe(false) // the link would change nothing, so the page does not follow it
    vi.advanceTimersByTime(100)
    expect(document.activeElement?.id).toBe('run-app-title')
  })

  it('also takes you to the app after choosing another card, and names the link by the app', () => {
    vi.useFakeTimers()
    const picked: string[] = []
    render(<><TemplateCards templates={templates} currentId="a" scrollToApp onPick={(id) => picked.push(id)} /><h1 id="run-app-title" tabIndex={-1}>App B</h1></>)
    const link = screen.getByRole('link', { name: 'Open App B' })
    expect(link.getAttribute('href')).toBe('#run/b')
    fireEvent.click(link)
    vi.advanceTimersByTime(100)
    expect(picked).toEqual(['b'])
    expect(document.activeElement?.id).toBe('run-app-title')
  })

  it('does not move the page on the first page, where there is no app below the cards', () => {
    vi.useFakeTimers()
    render(<><TemplateCards templates={templates} /><h1 id="run-app-title" tabIndex={-1}>x</h1></>)
    fireEvent.click(screen.getByRole('link', { name: 'Open App A' }))
    vi.advanceTimersByTime(100)
    expect(document.activeElement?.id).not.toBe('run-app-title')
  })
})
