import { describe, expect, it } from 'vitest'
import { createLoopNoteMessages, renderLoopNote } from './loop-notes'

describe('loop_notes', () => {
  it('lays items under the header as bullets, or as paragraphs', () => {
    expect(renderLoopNote({ header: '[h]' }, ['a', 'b'])).toBe('[h]\n- a\n- b')
    expect(renderLoopNote({ header: '[h]', layout: 'paragraphs' }, ['a', 'b'])).toBe('[h]\na\n\nb')
  })
  it('builds the four message functions from one table', () => {
    const m = createLoopNoteMessages({ review: { header: 'R' }, recovery: { header: 'F' }, steering: { header: 'S' }, investigation: { header: 'I', layout: 'paragraphs' } })
    expect([m.review(['x']), m.recovery(['x']), m.steering(['x', 'y']), m.investigation(['x', 'y'])]).toEqual(['R\n- x', 'F\n- x', 'S\n- x\n- y', 'I\nx\n\ny'])
  })
})
