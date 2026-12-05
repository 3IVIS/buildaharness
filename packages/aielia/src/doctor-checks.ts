import { stat } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { checkCommand, checkDirectoryExists, checkDirectoryWritable, type CommandProbe, type FsBackend } from '@buildaharness/runtime'
import { memoryStatusChecks, type DoctorCheck } from './cli-session.js'
export { checkProxyHealth } from './proxy-health.js'
import type { MemoryStatus } from './memory-service.js'

/**
 * Real I/O backing /doctor's checks (network fetch, subprocess spawn, filesystem stat) —
 * split out of cli.ts, deliberately not exported from this package's index (mirrors
 * shell-executor.ts/node-fs-backend.ts): only cli.ts, a Node-only caller, imports this.
 * cli-session.ts's formatDoctorReport does the actual rendering — this file only produces
 * the DoctorCheck[] input to that.
 */

const DOCTOR_CHECK_TIMEOUT_MS = 3000

/** Spawns `<claudePath> --version`, same path resolution ClaudeCliLLMClient uses — hard-timed so a hung/missing binary can't hang /doctor. The spawn (platform) is here; the verdict is the shared `checkCommand`. */
export function checkClaudeCli(claudePath: string): Promise<DoctorCheck> {
  const probe = () =>
    new Promise<CommandProbe>((resolvePromise) => {
      let settled = false
      const proc = spawn(claudePath, ['--version'], { stdio: ['ignore', 'ignore', 'ignore'] })
      const timeout = setTimeout(() => {
        if (settled) return
        settled = true
        proc.kill()
        resolvePromise({ status: 'timeout' })
      }, DOCTOR_CHECK_TIMEOUT_MS)
      proc.on('error', () => {
        if (settled) return
        settled = true
        clearTimeout(timeout)
        resolvePromise({ status: 'not_found' })
      })
      proc.on('close', (code) => {
        if (settled) return
        settled = true
        clearTimeout(timeout)
        resolvePromise(code === 0 ? { status: 'ok' } : { status: 'exit', code })
      })
    })
  return checkCommand(`claude binary (${claudePath})`, probe)
}

/** M6: memory store size vs budget, pending count, last consolidation, audit-log size. The rendering is the shared pure `memoryStatusChecks` (chat-ui calls it too). */
export function checkMemoryHealth(status: MemoryStatus): DoctorCheck[] {
  return memoryStatusChecks(status)
}

export function checkWorkspaceRoot(workspaceRoot: string): Promise<DoctorCheck> {
  return checkDirectoryExists(`workspace root exists (${workspaceRoot})`, async () => ((await stat(workspaceRoot)).isDirectory() ? 'directory' : 'other'))
}

export function checkDataDirWritable(backend: FsBackend, dataDir: string): Promise<DoctorCheck> {
  return checkDirectoryWritable(`data dir writable (${dataDir})`, backend, dataDir, join)
}
