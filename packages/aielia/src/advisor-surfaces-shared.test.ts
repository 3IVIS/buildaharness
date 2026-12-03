// The shared kernel-path match (runtime part) and the Aielia kernel list agree on every path in a table.
import { describe, it, expect } from 'vitest'
import { isKernelPathIn } from '@buildaharness/runtime'
import { KERNEL_PATHS, isKernelPath } from './harness-surfaces.js'

describe('shared kernel match equals the local one', () => {
  const paths = [...KERNEL_PATHS, './packages/aielia/src/tool-policy.ts', 'packages/aielia/src/new.test.ts', '.github/workflows/ci.yml', 'packages/proxy/x.ts', 'packages/proxy', 'packages/aielia/src/layer-policy-rules.ts', 'adapter/harness/recovery.py', 'docs/a.md', '']
  for (const p of paths) it(`path ${p || '(empty)'}`, () => {
    expect(isKernelPathIn(KERNEL_PATHS, p)).toBe(isKernelPath(p))
    expect(isKernelPathIn(KERNEL_PATHS, p, ['docs/a.md'])).toBe(isKernelPath(p, ['docs/a.md']))
  })
})
