import { describe, expect, it } from 'vitest'
import { screen, fireEvent } from '@testing-library/react'
import { designReducer, initialState } from './design-state'
import type { DesignAction } from './design-state'
import { DesignSurface } from './DesignSurface'
import { renderDesign } from './test-helpers'

const run = (actions: DesignAction[]) => actions.reduce(designReducer, initialState())

describe('record operations and app modules in the design surface', () => {
  it('adds an operation that starts as a valid declared one, and a module, and refuses a repeated or badly named one', () => {
    const s = run([{ type: 'addRecordOp', name: 'setNote' }, { type: 'addAppModule', name: 'tidy' }])
    expect((s.draft.record_ops as any).setNote).toMatchObject({ fn: { part: 'parts.article_ops', export: 'declaredOp' }, config: { kind: 'set_field', arg: 0 }, args: [{ name: 'value', type: 'string' }] })
    expect((s.draft.app_modules as any).tidy).toEqual({ path: 'src/app/tidy.ts', exports: ['run'] })
    for (const a of [{ type: 'addRecordOp', name: 'setNote' }, { type: 'addRecordOp', name: 'Bad' }, { type: 'addAppModule', name: 'tidy' }] as DesignAction[]) expect(designReducer(s, a)).toBe(s)
  })

  it('shows the sections, edits a field and removes an operation', () => {
    renderDesign(<DesignSurface />)
    const add = (placeholder: string, name: string) => {
      fireEvent.change(screen.getByLabelText(placeholder), { target: { value: name } })
      fireEvent.keyDown(screen.getByLabelText(placeholder), { key: 'Enter' })
    }
    add('New record operation name', 'setNote')
    add('New app module name', 'tidy')
    expect(screen.getByLabelText('Edit record_ops.setNote.description')).toBeTruthy()
    expect(screen.getByLabelText('Edit app_modules.tidy.path')).toBeTruthy()
    fireEvent.click(screen.getByLabelText('Edit record_ops.setNote.description'))
    fireEvent.change(screen.getByLabelText('record_ops.setNote.description'), { target: { value: 'Keep a note.' } })
    fireEvent.keyDown(screen.getByLabelText('record_ops.setNote.description'), { key: 'Enter' })
    expect(screen.getByText('Keep a note.')).toBeTruthy()
    fireEvent.click(screen.getByLabelText('Remove setNote'))
    expect(screen.queryByLabelText('Edit record_ops.setNote.description')).toBeNull()
  })
})
