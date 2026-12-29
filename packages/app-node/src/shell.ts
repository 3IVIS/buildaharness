import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import type { ShellExecutionResult } from '@buildaharness/runtime'
import { join } from 'node:path'
import { getNetworkContainmentProxy } from './network-containment.js'

const DEFAULT_TIMEOUT_MS = 30_000
const DEFAULT_MAX_OUTPUT_BYTES = 20_000
/** Never the parent process's full env (which would carry API keys and tokens into the command) — only these. */
const ALLOWED_ENV_VARS = ['PATH', 'HOME', 'LANG'] as const

function allowlistedEnv(names: readonly string[]): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const key of names) {
    const value = process.env[key]
    if (value !== undefined) env[key] = value
  }
  return env
}

/**
 * Forces the child's HTTP(S)_PROXY env vars at a loopback-only containment proxy scoped to
 * `networkAllowlist` (see network-containment.ts) — Decision 6's network-reachability half,
 * alongside allowlistedEnv()'s existing secret-stripping half. An empty/undefined allowlist still
 * starts the proxy, just with nothing in it, so every attempt is refused with a 403 rather than
 * skipping containment entirely — deny-all is the safe default until the user opts a host in.
 *
 * Deliberately does NOT set NO_PROXY/no_proxy for 127.0.0.1/localhost: most HTTP clients (curl
 * included) skip the configured proxy entirely for any host listed in NO_PROXY, which would let a
 * command reach an arbitrary loopback service (a local metadata endpoint, an unauthenticated
 * internal API, a Docker socket proxy) without ever going through the allowlist check — a
 * loopback target is not inherently safe and must be subject to the same allowlist as anything
 * else. The one loopback address that does need to stay reachable unconditionally is the
 * containment proxy's own listener, which this env never routes through itself (a client connects
 * to it directly via the proxy env vars, not through the proxy), so no exemption is needed there.
 */
async function networkContainmentEnv(networkAllowlist: readonly string[]): Promise<NodeJS.ProcessEnv> {
  const proxy = await getNetworkContainmentProxy(networkAllowlist)
  const proxyUrl = `http://127.0.0.1:${proxy.port}`
  return {
    HTTP_PROXY: proxyUrl,
    http_proxy: proxyUrl,
    HTTPS_PROXY: proxyUrl,
    https_proxy: proxyUrl,
  }
}

function truncateOutput(text: string, maxBytes: number): string {
  const encoded = new TextEncoder().encode(text)
  if (encoded.length <= maxBytes) return text
  const truncated = new TextDecoder('utf-8', { fatal: false }).decode(encoded.slice(0, maxBytes))
  return `${truncated}\n… (truncated)`
}

const isWindows = (): boolean => process.platform === 'win32'

/**
 * Ends the command and everything it started. Windows has no process groups to signal, so `taskkill /T` walks the tree
 * from the shell (which must still be alive for that). Its full path is used: the current folder is the workspace, and
 * a file there named taskkill must not be the one that runs.
 */
function killTree(proc: ChildProcess): void {
  const killShell = (): void => { proc.kill('SIGKILL') }
  if (!proc.pid) return killShell()
  if (!isWindows()) {
    try {
      process.kill(-proc.pid, 'SIGKILL')
    } catch {
      killShell()
    }
    return
  }
  const taskkill = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe')
  spawn(taskkill, ['/pid', String(proc.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true })
    .on('error', killShell)
    .on('close', (code) => { if (code !== 0) killShell() })
}

/**
 * Starts the command in the shell. On Windows its output must be asked for as UTF-8: `chcp` changes the hidden console of
 * a first cmd.exe, and a second one, started after it, runs the command (the first keeps writing its own output in the old
 * code page). The command travels in a variable expanded after the first cmd has read its line, so nothing in it is read
 * twice. Both programs are named by full path: the current folder is the workspace.
 */
function spawnShell(command: string, options: SpawnOptions & { env: NodeJS.ProcessEnv }): ChildProcess {
  if (!isWindows()) return spawn(command, { ...options, shell: true })
  const system = (name: string): string => `"${join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', name)}"`
  const cmd = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe')
  const line = `${system('chcp.com')} 65001>nul & ${system('cmd.exe')} /d /s /c "!BAH_COMMAND!"`
  return spawn(cmd, ['/d', '/v:on', '/s', '/c', `"${line}"`], { ...options, env: { ...options.env, BAH_COMMAND: command }, windowsVerbatimArguments: true })
}

export interface ShellCommandOptions {
  timeoutMs?: number
  maxOutputBytes?: number
  /** Hosts the command may reach through the containment proxy. None by default. */
  networkAllowlist?: readonly string[]
  /** Names of the parent's environment variables passed to the command, instead of PATH, HOME and LANG. */
  env?: readonly string[]
}

/**
 * Runs a command in a shell. It asks no one and checks no path: call it only for a command already approved, with an
 * already validated `cwd`. The environment is reduced to an explicit allowlist so a
 * secret like an API key can't leak into the command's environment,
 * plus network-containment.ts's loopback-only proxy forced via HTTP(S)_PROXY (Decision 6 — see
 * networkContainmentEnv's doc comment). A hard timeout ends the whole process tree (see killTree),
 * not just the immediate child, rather than leaving it running. A non-zero exit code is not a thrown error — it's
 * reported normally, same as a real shell; only a spawn failure (e.g. the shell itself couldn't
 * start) throws.
 */
export async function runShellCommand(command: string, cwd: string, options: ShellCommandOptions = {}): Promise<ShellExecutionResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES
  const containmentEnv = await networkContainmentEnv(options.networkAllowlist ?? [])

  return new Promise((resolvePromise, reject) => {
    const proc = spawnShell(command, {
      cwd,
      env: { ...allowlistedEnv(options.env ?? ALLOWED_ENV_VARS), ...containmentEnv },
      // A process group of its own, to kill it by. Not on Windows: a detached child has no console there, and the
      // output of the programs it starts is lost.
      detached: !isWindows(),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    let output = ''
    let timedOut = false
    let settled = false

    const finish = (exitCode: number | null): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolvePromise({
        output: truncateOutput(output, maxOutputBytes),
        exitCode: timedOut ? null : exitCode,
        timedOut,
      })
    }

    const timer = setTimeout(() => {
      timedOut = true
      killTree(proc)
      // 'close' waits for every stdout/stderr pipe to end; a descendant that left the process group
      // (setsid) keeps them open and would otherwise leave this promise pending forever.
      setTimeout(() => {
        proc.stdout?.destroy()
        proc.stderr?.destroy()
        finish(null)
      }, 2000).unref?.()
    }, timeoutMs)

    // Keep only what truncateOutput could ever return (plus a little slack for multi-byte chars):
    // a command that floods stdout for the whole timeout must not grow this string without bound.
    const append = (chunk: Buffer): void => {
      if (output.length <= maxOutputBytes * 2) output += chunk.toString('utf-8')
    }
    proc.stdout?.on('data', append)
    proc.stderr?.on('data', append)
    proc.on('error', (err: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(err)
    })
    proc.on('close', (exitCode: number | null) => finish(exitCode))
  })
}
