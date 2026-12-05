// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { excludeFromGit } from './git-exclude.js'

// Git hooks export GIT_DIR and friends; strip them so the temp repository can never touch the one running the tests.
const cleanGitEnv = (): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')))

describe('excludeFromGit', () => {
  it('adds the named folders once, under the app name', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'app-node-git-'))
    try {
      execFileSync('git', ['init', '-q'], { cwd: dir, stdio: 'pipe', env: cleanGitEnv() })
      expect(await excludeFromGit(dir, ['.state'], { appName: 'Folder Check' })).toEqual(['.state/'])
      expect(await excludeFromGit(dir, ['.state'], { appName: 'Folder Check' })).toEqual([])
      expect(readFileSync(join(dir, '.git', 'info', 'exclude'), 'utf8')).toContain('# Folder Check state (added automatically)\n.state/\n')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
