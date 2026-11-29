#!/usr/bin/env node
/**
 * The Python server is frozen: fixes that keep the API working are allowed, new features are not (docs/adr/009).
 * This check fails when a Python file is added under adapter/ that is not in scripts/frozen-python.json. Tests are not
 * frozen. A file that has been removed is taken off the list, so it cannot come back unnoticed.
 *
 *   node scripts/check-frozen-python.mjs
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

export const isFrozen = (path) => path.startsWith('adapter/') && path.endsWith('.py') && !path.startsWith('adapter/tests/')

export function checkFrozen(tracked, listed) {
  const present = new Set(tracked.filter(isFrozen))
  const known = new Set(listed)
  return [
    ...[...present].filter((p) => !known.has(p)).map((p) => `${p}: new Python file; write it in TypeScript`),
    ...[...known].filter((p) => !present.has(p)).map((p) => `${p}: gone; take it off scripts/frozen-python.json`),
  ]
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // tracked files only: other files on a developer's disk are not part of the repository
  const tracked = execFileSync('git', ['ls-files', 'adapter'], { cwd: ROOT, encoding: 'utf8' }).split('\n')
  const listed = JSON.parse(readFileSync(join(ROOT, 'scripts/frozen-python.json'), 'utf8'))
  const problems = checkFrozen(tracked, listed)
  if (problems.length) {
    console.error(problems.join('\n'))
    process.exit(1)
  }
  console.log(`Frozen Python: ok (${listed.length} files)`)
}
