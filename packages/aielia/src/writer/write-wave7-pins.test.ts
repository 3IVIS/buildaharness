import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { record } from './write-wave7-pins.corpus.js'

// The expected file was recorded from the code before the selection, autosave and comment logic moved into runtime parts.
const norm = (v: unknown): unknown => JSON.parse(JSON.stringify(v ?? null, (_k, x) => (x === undefined ? null : x)))
const expected = JSON.parse(readFileSync(join(__dirname, 'write-wave7-pins.expected.json'), 'utf8')) as Record<string, unknown>
const actual = norm(record()) as Record<string, unknown>

describe('write wave 7 pins (recorded from the code before it moved)', () => {
  for (const key of ['sections', 'expand', 'unit', 'autosave', 'comments']) it(key, () => expect(actual[key]).toEqual(expected[key]))
})
