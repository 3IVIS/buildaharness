// @vitest-environment node
// Any compiler stub or warning is an error (design 5), except the ones on the short list. The compiler is replaced here so the case can be made.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const reply = vi.hoisted(() => ({ code: 'print("ok")', warnings: [] as string[] }))
vi.mock('@buildaharness/compiler', () => ({ compileSpec: () => ({ runtime: 'langgraph', ...reply }) }))

const { exportDesign, ExportError } = await import('../src/index.js')
const { docTriage } = await import('./designs.js')

beforeEach(() => {
  reply.code = 'print("ok")'
  reply.warnings = []
})

describe('what the compiler says', () => {
  it('accepts the warning that batches run one at a time, and passes it on', () => {
    reply.warnings = ["map_nodes 'judge_map': the export runs one item at a time"]
    const r = exportDesign(docTriage(), { runtime: 'langgraph' })
    expect(r.warnings.some((w) => w.includes('runs one item at a time'))).toBe(true)
  })

  it('refuses any other warning', () => {
    reply.warnings = ["Unknown node type 'x' for 'y' — stub node emitted"]
    expect(() => exportDesign(docTriage(), { runtime: 'langgraph' })).toThrow(/the compiler warned/)
  })

  it.each([
    ["raise NotImplementedError('Implement lookup')"],
    ['return "Tool lookup is not yet configured in this runtime."'],
    ["return {}  # stub for unsupported type 'x'"],
  ])('refuses code that holds a placeholder: %s', (code) => {
    reply.code = code
    try {
      exportDesign(docTriage(), { runtime: 'langgraph' })
      throw new Error('not refused')
    } catch (e) {
      expect(e).toBeInstanceOf(ExportError)
      expect((e as InstanceType<typeof ExportError>).issues[0]!.message).toContain('placeholder')
    }
  })
})
