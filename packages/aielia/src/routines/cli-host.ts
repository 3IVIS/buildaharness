// Node only: the routine runner of the command line, over files in `<dataDir>/routines`. The desktop app must use the same
// folders, so that both see the same routines and only one runs them at a time.
import { readFile, writeFile } from 'node:fs/promises'
import { resolve as resolvePath } from 'node:path'
import { nodeFsBackend, nodeProcessAlive, nodeResolver } from '@buildaharness/app-node'
import { FileSystemAdapter, type ILLMClient, type LockFiles } from '@buildaharness/runtime'
import { createTransportProvider } from '@buildaharness/runtime/mail'
import { braveSearch } from '@buildaharness/runtime/web'
import type { AssistantConfig } from '../config.js'
import type { SendEmail } from '../email.js'
import { routineRunLine, type RoutinesCommandPorts } from './command.js'
import { createRoutineRunner } from './runner.js'
import { createFileRoutineStore } from './store.js'

export interface CliRoutinesOptions {
  dataDir: string
  config: AssistantConfig
  /** Absent where no model can be reached. Given no tools. */
  client?: ILLMClient
  /** Absent where email is not set up. */
  sendEmail?: SendEmail
  log: (line: string) => void
  now?: () => number
}

export type CliRoutines = RoutinesCommandPorts

export function createCliRoutines({ dataDir, config, client, sendEmail, log, now }: CliRoutinesOptions): CliRoutines {
  const dir = `${dataDir}/routines`
  const files = nodeFsBackend({ privateRoots: [dataDir] }) as LockFiles
  const { store, lock } = createFileRoutineStore({ files, dir, owner: { pid: process.pid }, isAlive: nodeProcessAlive, ...(now && { now }) })
  const kept = (namespace: string) => new FileSystemAdapter({ backend: files, baseDir: dir, namespace })
  const braveKey = config.braveApiKey
  const runner = createRoutineRunner({
    store,
    lock,
    flows: kept('flows'),
    state: kept('state'),
    ...(now && { now }),
    ...(client && { model: { client, pricing: { backend: config.llmBackend, model: config.model } } }),
    switchedOff: (routine, reason) => log(`"${routine.name}" was ${reason}.`),
    steps: {
      web: { resolve: nodeResolver() },
      ...(config.enableWeb && braveKey && { search: (query: string) => braveSearch(query, braveKey) }),
      notify: async ({ message, text }) => log(text ? `[routine] ${message}\n${text}` : `[routine] ${message}`),
      saveNote: async ({ id, title, text }) => {
        await files.mkdir(`${dir}/notes`)
        const path = `${dir}/notes/${id.replace(/[^\w.-]+/g, '_')}.md`
        await files.writeTextFile(path, `# ${title}\n\n${text}\n`)
        log(`[routine] note saved: ${path}`)
      },
      mailSend: {
        provider: createTransportProvider(async (message) => {
          if (!sendEmail) throw new Error('sending email is not set up')
          return sendEmail(message)
        }),
      },
    },
  })
  return {
    runner,
    store,
    canSend: sendEmail !== undefined,
    readFile: (path) => readFile(resolvePath(path), 'utf8'),
    writeFile: (path, text) => writeFile(resolvePath(path), text, 'utf8'),
  }
}

/** Ticks until `signal` is aborted. A tick that fails is reported and tried again at the next one. */
export async function runRoutinesDaemon(
  { runner, store }: Pick<CliRoutines, 'runner' | 'store'>,
  options: { signal: AbortSignal; log: (line: string) => void; everyMs?: number },
): Promise<void> {
  const { signal, log, everyMs = 30_000 } = options
  log('Running routines. Press Ctrl+C to stop.')
  while (!signal.aborted) {
    try {
      const result = await runner.tick()
      for (const run of result.runs) {
        const routine = await store.get(run.routineId)
        log(routineRunLine(run, routine.status === 'ok' ? routine.value.name : run.routineId))
      }
      for (const error of result.errors) log(`routine ${error.itemId}: ${error.reason}`)
    } catch (error) {
      log(`routines: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (signal.aborted) break
    await new Promise<void>((done) => {
      const finish = () => { clearTimeout(timer); signal.removeEventListener('abort', finish); done() }
      const timer = setTimeout(finish, everyMs)
      signal.addEventListener('abort', finish, { once: true })
    })
  }
}
