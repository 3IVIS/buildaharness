/**
 * Doctor: a list of checks run over ports, each giving pass, warn or fail with a label and a reason, and the plain-text
 * report. No fs, process or network is touched here; the app passes ports (a fetch, a stat, an fs backend, a command probe).
 */
import { messages } from '../i18n'

const english = {
  proxyReachable: 'proxy reachable',
  unexpectedBody: 'unexpected response body',
  timedOut: 'timed out',
  notFound: 'not found',
  notDirectory: 'not a directory',
  exited: 'exited with code {code}',
}
const t = messages('runtime.doctor', english)

export interface DoctorCheck {
  label: string
  ok: boolean
  /** Failure reason ("timed out", "not found", an HTTP status, etc.). Omitted on a passing check. */
  detail?: string
  /** A passing check that still wants attention. Only meaningful when `ok`. */
  warn?: boolean
}

export type DoctorStatus = 'pass' | 'warn' | 'fail'

export const doctorStatus = (check: DoctorCheck): DoctorStatus => (!check.ok ? 'fail' : check.warn ? 'warn' : 'pass')

/** One line per check: `  ✓ label`, `  ! label — detail` for a warning, `  ✗ label — detail` for a failure. A passing check never shows its detail. */
export function formatDoctorReport(checks: readonly DoctorCheck[]): string {
  return checks
    .map((c) => {
      const status = doctorStatus(c)
      if (status === 'warn') return `  ! ${c.label}${c.detail ? ` — ${c.detail}` : ''}`
      return `  ${c.ok ? '✓' : '✗'} ${c.label}${!c.ok && c.detail ? ` — ${c.detail}` : ''}`
    })
    .join('\n')
}

export function summarizeDoctor(checks: readonly DoctorCheck[]): { pass: number; warn: number; fail: number; ok: boolean } {
  const n = { pass: 0, warn: 0, fail: 0 }
  for (const c of checks) n[doctorStatus(c)]++
  return { ...n, ok: n.fail === 0 }
}

/** A check to run: one result or several. A check that throws becomes a failure naming its label. */
export interface DoctorItem {
  label: string
  run(): Promise<DoctorCheck | DoctorCheck[]> | DoctorCheck | DoctorCheck[]
}

/** Runs the items in order (so a report reads the same each time) and flattens their results. */
export async function runDoctor(items: readonly DoctorItem[]): Promise<DoctorCheck[]> {
  const out: DoctorCheck[] = []
  for (const item of items) {
    try {
      const r = await item.run()
      out.push(...(Array.isArray(r) ? r : [r]))
    } catch (err) {
      out.push({ label: item.label, ok: false, detail: err instanceof Error ? err.message : String(err) })
    }
  }
  return out
}

export interface HttpHealthOptions {
  /** Shown in the label in place of the URL (for example with credentials masked). Default: the URL. */
  display?: string
  fetch: typeof fetch
  timeoutMs?: number
  /** The path appended to the URL. Default `/health`. */
  path?: string
  /** Whether the body says healthy. Default: `{status: 'ok'}`. */
  healthy?: (body: unknown) => boolean
  /** Label words before the address. Default `proxy reachable`. */
  name?: string
}

/** GET <url><path>, hard-timed so a dead server cannot hang the report. */
export async function checkHttpHealth(url: string, options: HttpHealthOptions): Promise<DoctorCheck> {
  const path = options.path ?? '/health'
  const label = `${options.name ?? t('proxyReachable')} (${options.display ?? url}${path})`
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 3000)
  try {
    const res = await options.fetch(`${url}${path}`, { signal: controller.signal })
    if (!res.ok) return { label, ok: false, detail: `HTTP ${res.status}` }
    const body = (await res.json().catch(() => undefined)) as unknown
    const healthy = options.healthy ?? ((b) => (b as { status?: string } | undefined)?.status === 'ok')
    return healthy(body) ? { label, ok: true } : { label, ok: false, detail: t('unexpectedBody') }
  } catch (err) {
    const timedOut = err instanceof Error && err.name === 'AbortError'
    return { label, ok: false, detail: timedOut ? t('timedOut') : err instanceof Error ? err.message : String(err) }
  } finally {
    clearTimeout(timeout)
  }
}

/** What a probe of a command found. The probe (spawn, or Tauri's invoke) owns the timeout and the kill. */
export type CommandProbe = { status: 'ok' } | { status: 'exit'; code: number | null } | { status: 'not_found' } | { status: 'timeout' }

export async function checkCommand(label: string, probe: () => Promise<CommandProbe>): Promise<DoctorCheck> {
  const r = await probe()
  switch (r.status) {
    case 'ok':
      return { label, ok: true }
    case 'timeout':
      return { label, ok: false, detail: t('timedOut') }
    case 'not_found':
      return { label, ok: false, detail: t('notFound') }
    default:
      return { label, ok: false, detail: t('exited', { code: String(r.code) }) }
  }
}

export type PathKind = 'directory' | 'other' | 'missing'

export async function checkDirectoryExists(label: string, kindOf: () => Promise<PathKind>): Promise<DoctorCheck> {
  try {
    const kind = await kindOf()
    if (kind === 'directory') return { label, ok: true }
    return { label, ok: false, detail: kind === 'other' ? t('notDirectory') : t('notFound') }
  } catch {
    return { label, ok: false, detail: t('notFound') }
  }
}

export interface WritableBackend {
  mkdir(path: string): Promise<void>
  writeTextFile(path: string, contents: string): Promise<void>
  removeFile(path: string): Promise<void>
}

/** Writes and removes a probe file in the folder. `join` is the platform's path join; `probe` the file's name, for a platform that refuses dot files. */
export async function checkDirectoryWritable(label: string, backend: WritableBackend, dir: string, join: (dir: string, name: string) => string, probe = '.doctor-check'): Promise<DoctorCheck> {
  const probePath = join(dir, probe)
  try {
    await backend.mkdir(dir)
    await backend.writeTextFile(probePath, 'ok')
    await backend.removeFile(probePath)
    return { label, ok: true }
  } catch (err) {
    return { label, ok: false, detail: err instanceof Error ? err.message : String(err) }
  }
}
