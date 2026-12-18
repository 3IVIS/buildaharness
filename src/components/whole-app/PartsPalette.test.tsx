import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { PartsPalette, PART_MIME } from './PartsPalette'
import type { PartSummary } from '../../design/design-state'

afterEach(cleanup)

const part = (id: string, ops: string[]): PartSummary => ({ id, description: `${id} does a thing`, role: 'node', modelCalls: '0', approval: 'none', support: [], stepOperations: ops, isDecision: false }) as PartSummary
const parts = [part('parts.documents', ['listDocuments']), part('parts.judge_batch', ['judgeBatch']), part('parts.activity_log', [])]

describe('PartsPalette', () => {
  it('lists the parts that can be used as a step, with their operations, and leaves out the ones that cannot', () => {
    render(<PartsPalette parts={parts} onAdd={() => {}} />)
    expect(screen.getByRole('button', { name: 'Add documents listDocuments' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add judge_batch judgeBatch' })).toBeTruthy()
    expect(screen.queryByText('activity_log')).toBeNull()
  })
  it('adds a part when it is pressed', () => {
    const onAdd = vi.fn()
    render(<PartsPalette parts={parts} onAdd={onAdd} />)
    fireEvent.click(screen.getByRole('button', { name: 'Add documents listDocuments' }))
    expect(onAdd).toHaveBeenCalledWith('parts.documents', 'listDocuments')
  })
  it('carries the part when it is dragged, for a drop on a lane', () => {
    render(<PartsPalette parts={parts} onAdd={() => {}} />)
    const data: Record<string, string> = {}
    fireEvent.dragStart(screen.getByRole('button', { name: 'Add judge_batch judgeBatch' }), { dataTransfer: { setData: (k: string, v: string) => { data[k] = v }, effectAllowed: '' } })
    expect(JSON.parse(data[PART_MIME]!)).toEqual({ partId: 'parts.judge_batch', operation: 'judgeBatch' })
  })
  it('filters the list', () => {
    render(<PartsPalette parts={parts} onAdd={() => {}} />)
    fireEvent.change(screen.getByLabelText('Find a part'), { target: { value: 'judge' } })
    expect(screen.queryByRole('button', { name: 'Add documents listDocuments' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Add judge_batch judgeBatch' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Find a part'), { target: { value: 'zzz' } })
    expect(screen.getByText('No part matches.')).toBeTruthy()
  })
})
