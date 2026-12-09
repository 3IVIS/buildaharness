// The service's settings that come from the environment (the compose file and the Dockerfile set them), read in one place.
export const DEFAULT_RUN_LIMIT = 1000
export const DEFAULT_REQUEST_TIMEOUT_MS = 120_000
export const DEFAULT_SHUTDOWN_GRACE_MS = 15_000

export interface ServiceSettings {
  /** NODE_SERVICE_RUN_LIMIT: harness runs kept besides the checkpointed ones (newest first). */
  maxRuns: number
  /** NODE_SERVICE_REQUEST_TIMEOUT_MS: a request that takes longer is answered 504; 0 turns the limit off. */
  requestTimeoutMs: number
  /** NODE_SERVICE_SHUTDOWN_GRACE_MS: how long a stopping service waits for calls in progress. */
  shutdownGraceMs: number
  /** NODE_SERVICE_EXPERIENCE_STORE: `file` (default, `<data>/experience/store.json`) or `postgres` (the experience tables of migrations 0011/0012 at DATABASE_URL). */
  experienceStore: 'file' | 'postgres'
  /** DATABASE_URL, read only when `experienceStore` is `postgres`. */
  databaseUrl: string | undefined
}

function whole(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number): number {
  const raw = env[name]
  if (raw === undefined || raw.trim() === '') return fallback
  const value = Number(raw)
  // a typo must not silently become the default: a limit of "1O00" would otherwise keep 1000 and hide the mistake
  if (!Number.isInteger(value) || value < min) throw new Error(`${name} must be a whole number of at least ${min}, not "${raw}"`)
  return value
}

export function readSettings(env: NodeJS.ProcessEnv = process.env): ServiceSettings {
  const kind = (env['NODE_SERVICE_EXPERIENCE_STORE'] ?? '').trim().toLowerCase()
  // a typo must not silently keep the file store while the operator believes Postgres is in use
  if (kind !== '' && kind !== 'file' && kind !== 'postgres') throw new Error(`NODE_SERVICE_EXPERIENCE_STORE must be "file" or "postgres", not "${env['NODE_SERVICE_EXPERIENCE_STORE']}"`)
  const databaseUrl = env['DATABASE_URL']?.trim() || undefined
  if (kind === 'postgres' && !databaseUrl) throw new Error('NODE_SERVICE_EXPERIENCE_STORE=postgres needs DATABASE_URL')
  return {
    experienceStore: kind === 'postgres' ? 'postgres' : 'file',
    databaseUrl: kind === 'postgres' ? databaseUrl : undefined,
    maxRuns: whole(env, 'NODE_SERVICE_RUN_LIMIT', DEFAULT_RUN_LIMIT, 1),
    requestTimeoutMs: whole(env, 'NODE_SERVICE_REQUEST_TIMEOUT_MS', DEFAULT_REQUEST_TIMEOUT_MS, 0),
    shutdownGraceMs: whole(env, 'NODE_SERVICE_SHUTDOWN_GRACE_MS', DEFAULT_SHUTDOWN_GRACE_MS, 0),
  }
}
