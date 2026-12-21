import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { KeyEntry } from './KeyEntry'

afterEach(cleanup)

describe('entering a key', () => {
  it('has one field and one button, and the button waits for a key', () => {
    render(<KeyEntry held={false} onUse={() => {}} onForget={() => {}} />)
    expect((screen.getByRole('button', { name: 'Use for this tab' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByRole('button', { name: 'Forget the key' })).toBeNull()
  })

  it('hands the key over once and empties the field; Enter does the same as the button', () => {
    const got: string[] = []
    render(<KeyEntry held={false} onUse={(k) => void got.push(k)} onForget={() => {}} />)
    const field = screen.getByLabelText('Key') as HTMLInputElement
    fireEvent.change(field, { target: { value: 'sk-test-1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Use for this tab' }))
    expect(got).toEqual(['sk-test-1'])
    expect(field.value).toBe('')
    fireEvent.change(field, { target: { value: 'sk-test-2' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(got).toEqual(['sk-test-1', 'sk-test-2'])
  })

  it('once a key is held it says so, shows no field, and offers only to forget it', () => {
    let forgot = 0
    render(<KeyEntry held onUse={() => {}} onForget={() => void forgot++} />)
    expect(screen.getByRole('status').textContent).toContain('A key is held for this tab')
    expect(screen.queryByLabelText('Key')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Forget the key' }))
    expect(forgot).toBe(1)
  })
})

describe('entering a key for a provider', () => {
  it('refuses a key that plainly belongs to another provider, in a plain sentence, and keeps what was typed out of the app', () => {
    const got: string[] = []
    render(<KeyEntry backend="deepseek" held={false} onUse={(k) => void got.push(k)} onForget={() => {}} />)
    fireEvent.change(screen.getByLabelText('Key'), { target: { value: 'sk-ant-api03-0123456789abcdef0123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Use for this tab' }))
    expect(screen.getByRole('alert').textContent).toMatch(/looks like an Anthropic key, not a DeepSeek one/)
    expect(got).toEqual([])
    fireEvent.change(screen.getByLabelText('Key'), { target: { value: ' "sk-0123456789abcdef0123" ' } })
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Use for this tab' }))
    expect(got).toEqual(['sk-0123456789abcdef0123'])
  })
})
