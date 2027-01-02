// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import baseline from './direction-neutral.baseline.json'

/**
 * Arabic reads right to left, so a style says "start" and "end", never "left" and "right": `margin-inline-start`,
 * `inset-inline-end`, `text-align: start`. The lines that still name a side are counted per file in the baseline, which
 * only goes down. A line that must name a side (something tied to the screen, not to reading order) ends with
 * a `physical-side` comment. After removing some: `UPDATE_DIRECTION_BASELINE=1 npx vitest run direction-neutral`.
 */
const NAMES_A_SIDE = /(margin|padding|border)-(left|right)\b|(margin|padding|border)(Left|Right)\b|text-align:\s*(left|right)|textAlign:\s*.(left|right)|(^|[;{(,]\s*)(left|right):\s/

const root = fileURLToPath(new URL('.', import.meta.url))

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sources(path)
    return /\.(css|tsx?)$/.test(entry.name) && !/\.test\./.test(entry.name) ? [path] : []
  })

const counts = (): Record<string, number> =>
  Object.fromEntries(
    sources(root)
      .map((path) => [relative(root, path).replace(/\\/g, '/'), readFileSync(path, 'utf8').split('\n').filter((line) => NAMES_A_SIDE.test(line) && !line.includes('physical-side')).length] as const)
      .filter(([, count]) => count > 0)
      .sort(([a], [b]) => a.localeCompare(b)),
  )

describe('direction-neutral styles', () => {
  it('adds no new line that names left or right', async () => {
    const now = counts()
    if (process.env.UPDATE_DIRECTION_BASELINE) {
      const { writeFileSync } = await import('node:fs')
      writeFileSync(join(root, 'direction-neutral.baseline.json'), `${JSON.stringify(now, null, 2)}\n`)
      return
    }
    const known = baseline as Record<string, number>
    const more = Object.entries(now).filter(([file, count]) => count > (known[file] ?? 0)).map(([file, count]) => `${file}: ${count}, was ${known[file] ?? 0}`)
    expect(more, 'use start/end instead of left/right (see the comment in this test)').toEqual([])
    const fewer = Object.entries(known).filter(([file, count]) => (now[file] ?? 0) < count).map(([file]) => file)
    expect(fewer, 'fewer than before: update the baseline so it cannot go back up').toEqual([])
  })
})
