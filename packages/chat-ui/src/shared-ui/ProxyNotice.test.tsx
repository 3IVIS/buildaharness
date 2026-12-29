import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ProxyNotice } from './ProxyNotice'

const env = (backend?: string): ImportMetaEnv => ({ VITE_ASSISTANT_WEB_BACKEND: backend }) as unknown as ImportMetaEnv

describe('ProxyNotice', () => {
  it('says what the proxy logs and links the terms on proxy builds', () => {
    render(<ProxyNotice env={env('proxy')} />)
    expect(screen.getByText(/logs your IP address \(kept up to seven days, to prevent misuse\).*never your search text/)).toBeTruthy()
    expect(screen.queryByText(/never your IP/)).toBeNull()
    expect(screen.getByRole('link', { name: 'Privacy' })).toBeTruthy()
  })
  it('bare drops the links', () => {
    render(<ProxyNotice env={env('proxy')} bare />)
    expect(screen.queryByRole('link')).toBeNull()
  })
  it('renders nothing on builds that do not use the proxy', () => {
    const { container } = render(<ProxyNotice env={env('direct')} />)
    expect(container.textContent).toBe('')
  })
})
