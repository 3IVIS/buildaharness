import { describe, expect, it } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { DesignSurface } from './DesignSurface'

describe('DesignSurface', () => {
  it('lists parts, adds one to a new action and shows live problems', () => {
    render(<DesignSurface />)
    expect(screen.getByText(/problem/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('New action name'), { target: { value: 'list' } })
    fireEvent.keyDown(screen.getByLabelText('New action name'), { key: 'Enter' })
    fireEvent.click(screen.getByText('documents'))
    expect(screen.getByLabelText('Framework support').textContent).toMatch(/langgraph/)
    fireEvent.click(screen.getByText('Add listDocuments to action'))
    expect(screen.getByLabelText('Remove documents')).toBeTruthy()
    expect(screen.getByLabelText('documents port')).toBeTruthy()
  })
  it('click-to-edit changes a value', () => {
    render(<DesignSurface />)
    fireEvent.click(screen.getByLabelText('Edit identity.name'))
    const input = screen.getByLabelText('identity.name')
    fireEvent.change(input, { target: { value: 'Renamed' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.getByText('Renamed')).toBeTruthy()
    expect(screen.getByText(/unsaved/)).toBeTruthy()
  })
})
