// buildaharness-node-service
//   serve   [--registry file.mjs] [--data dir] [--port n] [--host h] [--allow-remote] [--probe-tools]   secret in NODE_SERVICE_SECRET
//           NODE_SERVICE_EXPERIENCE_STORE=postgres (+ DATABASE_URL): the shared experience store in the Postgres experience tables, not a file
//           harness nodes: NODE_SERVICE_MODEL_URL (+ NODE_SERVICE_MODEL_KEY) for belief inference; --probe-tools looks tools up on PATH
//   run     [--registry file.mjs] [--data dir] -- <command...>   starts the service and the command, then stops both
//   approvals | approve <id> | deny <id>   [--data dir]
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { registry as shipped, type NodePorts, type NodeRegistry } from '@buildaharness/nodes'
import { approvalStore } from './approvals'
import { readSettings } from './config'
import { experienceAdmin, openPgExperienceStore } from './experience-pg'
import { chatCompletionClient, probeOnPath } from './harness-deps'
import { listen } from './service'

/** A module's `registry`, and the `ports` its nodes need beyond the service's own (a mailbox, say). */
async function load(path: string | undefined): Promise<{ registry: NodeRegistry; ports?: Partial<NodePorts> }> {
  if (!path) return { registry: shipped }
  const module = (await import(pathToFileURL(resolve(path)).href)) as { registry?: NodeRegistry; ports?: Partial<NodePorts> }
  if (typeof module.registry?.get !== 'function') throw new Error(`${path} does not export a node registry as "registry"`)
  return { registry: module.registry, ports: module.ports }
}

async function main(argv: string[]): Promise<number> {
  const dashes = argv.indexOf('--')
  const own = dashes === -1 ? argv : argv.slice(0, dashes)
  const child = dashes === -1 ? [] : argv.slice(dashes + 1)
  const { values, positionals } = parseArgs({
    args: own,
    allowPositionals: true,
    options: {
      registry: { type: 'string' },
      data: { type: 'string', default: '.buildaharness-nodes' },
      port: { type: 'string', default: '0' },
      host: { type: 'string', default: '127.0.0.1' },
      'allow-remote': { type: 'boolean', default: false },
      'probe-tools': { type: 'boolean', default: false },
    },
  })
  const [command, id] = positionals
  const dataDir = resolve(values.data!)

  if (command === 'approvals') {
    for (const a of await approvalStore(join(dataDir, 'approvals')).list()) {
      console.info(JSON.stringify(a))
    }
    return 0
  }
  if (command === 'approve' || command === 'deny') {
    if (!id) throw new Error(`${command} needs an approval id`)
    const record = await approvalStore(join(dataDir, 'approvals')).decide(id, command === 'approve')
    console.info(`${record.status}: ${record.node} for run ${record.runId}, step ${record.step}`)
    return 0
  }

  if (command === 'serve') {
    const secret = process.env.NODE_SERVICE_SECRET ?? ''
    const modelUrl = process.env.NODE_SERVICE_MODEL_URL
    const settings = readSettings()
    // default: the file store inside the service (nothing here changes). Postgres only when asked for.
    const pgStore =
      settings.experienceStore === 'postgres'
        ? await openPgExperienceStore({ connectionString: settings.databaseUrl!, onError: (message) => console.warn(`node service: ${message}`) })
        : undefined
    if (pgStore && !pgStore.available) console.warn('node service: the Postgres experience store could not be read; runs with experience_store "shared" learn nothing until POST /v1/harness/experience/refresh succeeds')
    const { url, drain } = await listen(
      {
        ...(await load(values.registry)),
        secret,
        dataDir,
        requestTimeoutMs: settings.requestTimeoutMs,
        harness: {
          maxRuns: settings.maxRuns,
          ...(pgStore ? { experienceStore: pgStore, experienceAdmin: experienceAdmin(pgStore) } : {}),
          log: (line) => console.info(line),
          complete: modelUrl ? chatCompletionClient(modelUrl, process.env.NODE_SERVICE_MODEL_KEY) : undefined,
          probeTool: values['probe-tools'] ? (tool) => probeOnPath(tool) : undefined,
        },
      },
      { port: Number(values.port), host: values.host, allowRemote: values['allow-remote'] },
    )
    console.info(`node service listening on ${url}`)
    // docker stop sends SIGTERM: finish the calls in progress (their run files are written before the reply), then exit
    return new Promise<number>((done) => {
      let stopping = false
      const stop = (signal: string) => {
        if (stopping) return
        stopping = true
        console.info(`node service stopping on ${signal}`)
        void drain(settings.shutdownGraceMs)
          .then(() => pgStore?.close())
          .then(() => done(0))
      }
      process.once('SIGTERM', () => stop('SIGTERM'))
      process.once('SIGINT', () => stop('SIGINT'))
    })
  }

  if (command === 'run') {
    if (!child.length) throw new Error('run needs a command after --')
    // a secret of this run only, shared with the command it starts and nothing else
    const secret = randomBytes(32).toString('hex')
    const { server, url } = await listen({ ...(await load(values.registry)), secret, dataDir })
    try {
      const env = { ...process.env, NODE_SERVICE_URL: url, NODE_SERVICE_SECRET: secret }
      return await new Promise<number>((done, reject) => {
        const proc = spawn(child[0]!, child.slice(1), { stdio: 'inherit', env })
        proc.once('error', reject)
        proc.once('exit', (code) => done(code ?? 1))
      })
    } finally {
      server.close()
    }
  }
  throw new Error('commands: serve, run, approvals, approve <id>, deny <id>')
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(2)
  },
)
