#!/usr/bin/env node
// buildaharness-export <design.json> --runtime <name> --out <dir> [--only a,b] [--bundle]
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { bundleHost, bundleMastraSteps } from './bundle.js'
import { ExportError } from './errors.js'
import { exportFromFile } from './from-file.js'
import { EXPORT_RUNTIMES, EXPORTER_VERSION } from './version.js'
import { writeExport } from './write.js'

const USAGE = `buildaharness-export <design.json> --runtime <name> --out <dir> [--only a,b]

Writes a framework export from an app design file (<id>.app.json): one flow per action, compiled for the framework, and the steps they call.
A custom action with "fn" is exported with its module, read from the app project (the folder above design/, or the design's own folder).

  -r, --runtime <name>  ${EXPORT_RUNTIMES.join(' | ')}
  -o, --out <dir>       where to write it: a new or empty folder. Nothing is ever overwritten.
      --only <a,b>      export only these actions; the README lists what is left out. Without it, every action must be exportable.
      --bundle          also build host/host.mjs and copy in the node service and its Python client (Mastra: host/mastra-steps.mjs only; needs a checkout of buildaharness)
      --check           only check that the design can be exported; write nothing
  -h, --help
  -v, --version

Exit code: 0 done, 1 the design was refused or the folder cannot be used (nothing was written), 2 the command line was not understood.`

export async function main(argv: string[], write: (text: string) => void = (t) => void process.stdout.write(t), fail: (text: string) => void = (t) => void process.stderr.write(t)): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: { runtime: { type: 'string', short: 'r' }, out: { type: 'string', short: 'o' }, only: { type: 'string' }, bundle: { type: 'boolean' }, check: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } },
    })
  } catch (e) {
    fail(`${e instanceof Error ? e.message : String(e)}\n\n${USAGE}\n`)
    return 2
  }
  const { values, positionals } = parsed
  if (values.help) return write(`${USAGE}\n`), 0
  if (values.version) return write(`${EXPORTER_VERSION}\n`), 0
  if (positionals.length !== 1 || !values.runtime || (!values.out && !values.check)) {
    fail(`Give one design file, --runtime and --out <dir> (or --check).\n\n${USAGE}\n`)
    return 2
  }
  try {
    const only = values.only?.split(',').map((s) => s.trim()).filter(Boolean)
    const result = await exportFromFile(positionals[0]!, { runtime: values.runtime, ...(only?.length ? { only } : {}) })
    const left = result.leftOut.length ? `; left out: ${result.leftOut.join(', ')}` : ''
    if (values.check) return write(`${result.id}: the design can be exported to ${result.runtime} (${result.flows.length} flows${left}). Nothing was written.\n`), 0
    await writeExport(result.files, values.out!)
    if (values.bundle) await (result.runtime === 'mastra' ? bundleMastraSteps(values.out!) : bundleHost(values.out!))
    write(`${result.id}: wrote ${result.files.length} files (${result.flows.length} flows${left}) to ${values.out}\n`)
    for (const w of result.warnings) write(`warning: ${w}\n`)
    return 0
  } catch (e) {
    fail(e instanceof ExportError ? `${e.message}\nNothing was written.\n` : `${e instanceof Error ? e.message : String(e)}\n`)
    return 1
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2))
}
