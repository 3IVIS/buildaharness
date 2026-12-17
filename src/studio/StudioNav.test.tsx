import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { StudioNav, viewOfHash } from './StudioNav'

afterEach(cleanup)

describe('the view navigation', () => {
  it('reads the view from the hash', () => {
    expect(viewOfHash('#run')).toBe('run')
    expect(viewOfHash('#run/doc-triage')).toBe('run')
    expect(viewOfHash('#design')).toBe('design')
    expect(viewOfHash('#compare')).toBe('compare')
    expect(viewOfHash('')).toBe('canvas')
  })
  it('links the three views and marks the current one', () => {
    render(<StudioNav current="design" />)
    expect(screen.getByRole('link', { name: 'Design an app' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('link', { name: 'Run an app' }).getAttribute('href')).toBe('#run')
    expect(screen.getByRole('link', { name: 'Flow canvas' }).getAttribute('aria-current')).toBeNull()
  })
})
