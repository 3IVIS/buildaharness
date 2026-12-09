// Runs the service on its own: `MEMORY_STORE=file|memory|postgres`, `MEMORY_SERVICE_KEY` (the shared secret the Python proxy sends),
// `MEMORY_DATA_DIR` (file store), `DATABASE_URL` (postgres; needs the optional `pg` package), `PORT` (default 8010), `HOST` (default 127.0.0.1).
import { serve } from '@hono/node-server'
import { createMemoryApp } from './app'
import { sharedSecretAuthorizer } from './authorize'
import { FileMemoryStore } from './file-store'
import { createPgMemoryStore } from './pg-store'
import { InMemoryMemoryStore, type MemoryStore } from './store'

async function storeFromEnv(env: NodeJS.ProcessEnv): Promise<MemoryStore> {
  const kind = env.MEMORY_STORE ?? 'file'
  if (kind === 'memory') return new InMemoryMemoryStore()
  if (kind === 'file') return new FileMemoryStore(env.MEMORY_DATA_DIR ?? '.memory-service-data')
  if (kind === 'postgres') {
    if (!env.DATABASE_URL) throw new Error('MEMORY_STORE=postgres needs DATABASE_URL')
    return createPgMemoryStore({ connectionString: env.DATABASE_URL.replace(/^postgresql\+\w+:/, 'postgresql:') })
  }
  throw new Error(`unknown MEMORY_STORE: ${kind}`)
}

async function main(): Promise<void> {
  const secret = process.env.MEMORY_SERVICE_KEY
  if (!secret) throw new Error('MEMORY_SERVICE_KEY is required (the shared secret the authenticating proxy sends)')
  const app = createMemoryApp({ store: await storeFromEnv(process.env), authorize: sharedSecretAuthorizer({ secret }) })
  const port = Number(process.env.PORT ?? 8010)
  const hostname = process.env.HOST ?? '127.0.0.1'
  serve({ fetch: app.fetch, port, hostname })
  console.info(`memory-service listening on http://${hostname}:${port}`)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
