import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { WorkspaceHome } from './WorkspaceHome'

afterEach(cleanup)

describe('the first page', () => {
  it('is the workspace: a slim strip to start from, and the app map', () => {
    render(<WorkspaceHome />)
    expect(screen.getByRole('navigation', { name: 'Start' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Describe an app in words' }).getAttribute('href')).toBe('#build')
    expect(screen.getByRole('region', { name: 'App map' })).toBeTruthy()
  })

  it('has no page of introduction in front of the work', () => {
    render(<WorkspaceHome />)
    expect(screen.queryByRole('heading', { name: 'What do you want to do?' })).toBeNull()
  })
})
