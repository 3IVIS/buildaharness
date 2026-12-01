// A small app on the command-line base alone: it keeps notes in a file and writes only what was approved.
//   run:  startNotesApp({ root: '/some/folder', argv: process.argv.slice(2) })
import { createApprovals, createJobRunner, fileWriteKind, memoryStore, type AppIdentity } from '@buildaharness/runtime'
import { commandLineHelp, createCliHost, nodeFsBackend, parseCommandLine, reviewApproval, runJob, type ArgSpec, type CliHostOptions } from '@buildaharness/app-node'

export const NOTES_IDENTITY: AppIdentity = { id: 'notes', name: 'Notes', version: '0.1.0', envPrefix: 'NOTES' }

const ARGS: ArgSpec = { name: 'notes', version: NOTES_IDENTITY.version, summary: 'keep notes, with approval' }

export async function startNotesApp(o: { root: string; argv?: string[] } & Pick<CliHostOptions, 'input' | 'output' | 'env' | 'nonInteractive'>): Promise<number> {
  const out = o.output ?? process.stdout
  const parsed = parseCommandLine(o.argv ?? [], ARGS)
  if (parsed.kind !== 'run') {
    out.write(`${parsed.kind === 'help' ? commandLineHelp(ARGS) : parsed.kind === 'version' ? ARGS.version : parsed.message}\n`)
    return parsed.kind === 'error' ? 2 : 0
  }

  const fs = nodeFsBackend()
  const file = `${o.root}/notes.txt`
  const approvals = createApprovals({ kinds: { write: fileWriteKind(fs, o.root) }, store: memoryStore() })
  const jobs = createJobRunner()
  const read = async (): Promise<string> => (await fs.readTextFile(file)) ?? ''

  const host = createCliHost({
    identity: NOTES_IDENTITY,
    input: o.input,
    output: o.output,
    env: o.env,
    nonInteractive: o.nonInteractive,
    commands: [
      { name: '/list', usage: '/list', description: 'Show the notes', run: async () => host.print((await read()) || 'No notes.') },
      {
        name: '/count',
        usage: '/count',
        description: 'Count the notes, as a job with progress',
        run: async () => {
          const lines = (await read()).split('\n').filter(Boolean)
          await runJob(host, jobs.start('count', async (ctx) => {
            lines.forEach((_, i) => ctx.progress({ kind: 'count', label: 'Counting', done: i + 1, total: lines.length }))
            ctx.note(`${lines.length} notes`, 'good')
          }))
        },
      },
    ],
  })

  host.print(`${NOTES_IDENTITY.name} ${NOTES_IDENTITY.version}. /help lists the commands; any other line is a note.`)
  // Any other line is a note to add.
  await host.serve(async (line) => {
    const pending = await approvals.stage('write', { path: 'notes.txt', content: `${await read()}${line}\n` })
    await reviewApproval(host, approvals, pending.id)
  })
  return 0
}
