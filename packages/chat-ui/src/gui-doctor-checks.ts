import { invoke } from '@tauri-apps/api/core'
import { checkDirectoryWritable, type FsBackend } from '@buildaharness/runtime'
import type { DoctorCheck } from '@buildaharness/aielia'
import { t } from './messages/doctor'

/**
 * Browser/desktop equivalents of aielia's doctor-checks.ts (CLI-only, Node-only —
 * uses node:child_process/node:fs/promises, so it can't be imported here). Same checks, same
 * DoctorCheck shape (reused from the package so SettingsScreen's formatDoctorReport renders
 * both consistently), different plumbing per platform: `fetch` in a plain browser,
 * `@tauri-apps/api/core`'s `invoke` on desktop.
 */

const DOCTOR_CHECK_TIMEOUT_MS = 3000

/**
 * Browser-only, `webBackend: 'proxy'` sidecar to the shared checkProxyHealth (@buildaharness/aielia): a real `POST
 * <proxyUrl>/web/search` call (not just `/health`) so Settings can tell "the proxy is up" apart
 * from "the proxy is up but /web/search 401s / the Brave key is missing / DDG scraping broke" —
 * see the internal plan's W5 section.
 */
export async function checkWebSearchReachable(proxyUrl: string, authToken: string): Promise<DoctorCheck> {
  const label = t('webSearch', { address: `${proxyUrl}/web/search` })
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), DOCTOR_CHECK_TIMEOUT_MS)
  try {
    const res = await fetch(`${proxyUrl}/web/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ query: 'buildaharness doctor check' }),
      signal: controller.signal,
    })
    const body = (await res.json().catch(() => undefined)) as { results?: unknown[]; error?: string } | undefined
    if (!res.ok) return { label, ok: false, detail: body?.error ?? `HTTP ${res.status}` }
    return Array.isArray(body?.results) ? { label, ok: true } : { label, ok: false, detail: t('unexpectedBody') }
  } catch (err) {
    const timedOut = err instanceof Error && err.name === 'AbortError'
    return { label, ok: false, detail: timedOut ? t('timedOut') : err instanceof Error ? err.message : String(err) }
  } finally {
    clearTimeout(timeout)
  }
}

/** Desktop-only: invokes the check_claude_available Tauri command (src-tauri/src/lib.rs), the GUI equivalent of the CLI's `claude --version` check. */
export async function checkClaudeAvailable(): Promise<DoctorCheck> {
  const label = t('claudeBinary')
  try {
    const available = await invoke<boolean>('check_claude_available')
    return available ? { label, ok: true } : { label, ok: false, detail: t('notFound') }
  } catch (err) {
    return { label, ok: false, detail: err instanceof Error ? err.message : String(err) }
  }
}

/** Desktop-only: confirms a workspace root actually resolved (a persisted pick, or the dev fallback) — parity with the CLI's checkWorkspaceRoot, without a redundant Tauri round-trip when the caller already has the resolved path. */
export function checkWorkspaceConfigured(workspaceRoot: string | undefined): DoctorCheck {
  return workspaceRoot ? { label: t('workspaceRootAt', { path: workspaceRoot }), ok: true } : { label: t('workspaceRoot'), ok: false, detail: t('notResolved') }
}

/**
 * Desktop-only: write+remove a throwaway probe file via the same FsBackend transcripts/config
 * already use — parity with the CLI's checkDataDirWritable. Unlike the CLI's `.doctor-check`,
 * this one avoids a leading dot: Tauri's fs scope defaults `require_literal_leading_dot` to
 * true on Unix (dotfiles aren't exposed by `$APPLOCALDATA/**` globs without it), so a dotfile
 * probe would always report a false "forbidden path" failure regardless of real writability.
 */
export function checkDataDirWritable(backend: FsBackend, dataDir: string): Promise<DoctorCheck> {
  return checkDirectoryWritable(t('dataDir', { path: dataDir }), backend, dataDir, (dir, name) => `${dir}/${name}`, 'doctor-check.tmp')
}
