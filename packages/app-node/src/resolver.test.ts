// @vitest-environment node
import { nodeResolver } from './resolver.js'

describe('nodeResolver', () => {
  it('resolves a name to its addresses without leaving the machine', async () => {
    expect(await nodeResolver()('127.0.0.1')).toEqual(['127.0.0.1'])
  })
})
