import { describe, expect, it } from 'vitest'
import { effectClassesOf } from './tool-effect-classes'

describe('effectClassesOf', () => {
  it('projects the class of each tool in the manifest\'s order', () => {
    expect(effectClassesOf({ a: { effectClass: 'read' }, b: { effectClass: 'write' } })).toEqual({ a: 'read', b: 'write' })
  })
})
