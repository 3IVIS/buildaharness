#!/usr/bin/env node
// bah <command> <project>: open, inspect and test a Build A Harness project on this machine.
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { BAH_VERSION } from './version.js'
import { runUpdateCommand } from './self-update.js'
import { doctor, formatChecks } from './doctor.js'
import { GATEWAY_USAGE, MCP_USAGE, runMcpGateway, startGateway } from './gateway-cli.js'
import { createClaudeCliClient } from './claude-client.js'
import { compareProjects, formatComparison } from './compare.js'
import { formatMeasurement, measureProject } from './measure.js'
import { createProviderClient, PROVIDER_BACKENDS, type ProviderBackend } from './provider-client.js'
import { packFolder, unpackFile } from './convert.js'
import { describeProject } from './inspect.js'
import { loadProject } from './load.js'
import { runProjectApp } from './run-app.js'
import { runProjectCases, standInFiles } from './run-cases.js'

const USAGE = `bah <command> [project]

A project is a .bah file or an unpacked project folder.

  update [--dry-run]  replace this standalone bah with the latest release (checked against its published sha256 first). --dry-run says what would happen and changes nothing.
  doctor              whether this machine can run bah: Node.js, the bundler, the libraries, a writable temp folder, a model key (value never shown).
  pack <folder> [--out file.bah]
                      one .bah file from a project folder. Never overwrites.
  unpack <file.bah> <folder>
                      a project folder from a .bah file, into a new or empty folder.
  compare <before> <after>
                      run the first project's cases against both versions, and say which cases a change breaks or fixes.
  measure <project> [--runs n] [--max-cost usd] [--case name] [--backend claude-cli|anthropic|openai|openrouter|deepseek] [--model id]
                      run the project's cases with a real model n times each (default 3), and say how often its decisions match the recorded ones and each other, with intervals and cost. The default backend is the claude command on this machine (your own login, no key); the others read ANTHROPIC_API_KEY, OPENAI_API_KEY, OPENROUTER_API_KEY or DEEPSEEK_API_KEY from the environment and need a model with a known price. No call starts past --max-cost (default 1).
  gateway mcp --policy <file> -- <server command>
                      the same gateway in front of an MCP server (stdio): denied tool calls never reach the server.
  gateway --policy <file>
                      a local gateway an existing agent asks before each tool call (approval, spending cap, audit). Try "bah gateway --help".
  inspect <project>   what the project is, what it asks first, and where it can run. Runs nothing.
  test <project>      run the project's cases with a pretend model: no key, no network, nothing kept.
  run <project> [app arguments]
                      run the app itself, as its own command line: real folders, the model key from the environment,
                      approvals asked here. Try "bah run <project> --help" for what the app takes.
  -h, --help
  -v, --version

Exit code: 0 done (and every case passes), 1 a case failed or the project cannot be used, 2 the command line was not understood.`

export async function main(argv: string[], write: (t: string) => void = (t) => void process.stdout.write(t), fail: (t: string) => void = (t) => void process.stderr.write(t)): Promise<number> {
  const [command, path] = argv
  if (command === 'gateway') {
    // only the gateway's own arguments: the server's may well hold -h
    const own = argv.includes('--') ? argv.slice(0, argv.indexOf('--')) : argv
    if (own.includes('--help') || own.includes('-h')) {
      write(`${argv[1] === 'mcp' ? MCP_USAGE : GATEWAY_USAGE}\n`)
      return 0
    }
    if (argv[1] === 'mcp') {
      return runMcpGateway(argv.slice(2), { stdin: process.stdin, stdout: process.stdout, note: (line) => fail(`${line}\n`) })
    }
    const started = await startGateway(argv.slice(1), { note: (line) => write(`${line}\n`) })
    if (!started.ok) {
      fail(`${started.message}\n`)
      return started.code
    }
    // runs until interrupted
    await new Promise<void>((resolve) => process.once('SIGINT', () => resolve()))
    await started.run.running.close()
    return 0
  }
  if (command === 'doctor' && argv.length === 1) {
    const checks = await doctor()
    write(`${formatChecks(checks)}\n`)
    // a missing model key is advice, not a fault: only a check that blocks bah itself fails the command
    return checks.filter((c) => !c.advice).every((c) => c.ok) ? 0 : 1
  }
  if (!command || command === '-h' || command === '--help') {
    write(`${USAGE}\n`)
    return command ? 0 : 2
  }
  if (command === 'update') {
    if (argv.length > 2 || (argv[1] !== undefined && argv[1] !== '--dry-run')) {
      fail(`${USAGE}\n`)
      return 2
    }
    return runUpdateCommand({ dryRun: argv[1] === '--dry-run', log: (line) => write(`${line}\n`) })
  }
  if (command === '-v' || command === '--version') {
    write(`bah ${BAH_VERSION}\n`)
    return 0
  }
  if (command === 'pack' && path) {
    const flag = argv[2]
    if (argv.length !== 2 && !(argv.length === 4 && (flag === '--out' || flag === '-o'))) {
      fail(`${USAGE}\n`)
      return 2
    }
    const r = await packFolder(path, argv[3])
    ;(r.ok ? write : fail)(`${r.message}\n`)
    return r.ok ? 0 : 1
  }
  if (command === 'compare' && path && argv.length === 3) {
    const [a, b] = [await loadProject(path), await loadProject(argv[2]!)]
    if (!a.ok || !b.ok) {
      fail(`${a.ok ? '' : `${a.message}\n`}${b.ok ? '' : `${b.message}\n`}`)
      return 1
    }
    try {
      const rows = await compareProjects(a.project, b.project)
      write(`${formatComparison(rows)}\n`)
      return rows.some((r) => r.change === 'broke') ? 1 : 0
    } catch (e) {
      fail(`${e instanceof Error ? e.message : String(e)}\n`)
      return 1
    }
  }
  if (command === 'measure' && path) {
    const flags = argv.slice(2)
    const take = (name: string): string | undefined => {
      const i = flags.indexOf(name)
      return i >= 0 ? flags[i + 1] : undefined
    }
    const known = new Set(['--runs', '--max-cost', '--case', '--backend', '--model'])
    // a flag with no value must not fall back to the default: the default backend makes real calls
    const bad = flags.filter((f, i) => f.startsWith('--') ? !known.has(f) || flags[i + 1] === undefined || flags[i + 1]!.startsWith('--') : !known.has(flags[i - 1] ?? ''))
    const runs = Number(take('--runs') ?? 3)
    const maxCost = Number(take('--max-cost') ?? 1)
    const backend = take('--backend') ?? 'claude-cli'
    if (bad.length > 0 || !Number.isInteger(runs) || runs < 1 || runs > 20 || !(maxCost > 0) || (backend !== 'claude-cli' && !(PROVIDER_BACKENDS as readonly string[]).includes(backend))) {
      fail(`${USAGE}\n(--runs is a whole number from 1 to 20, --max-cost is above 0, --backend is claude-cli, anthropic, openai, openrouter or deepseek)\n`)
      return 2
    }
    let client
    if (backend === 'claude-cli') client = createClaudeCliClient({ ...(take('--model') ? { model: take('--model')! } : {}) })
    else {
      const made = createProviderClient(backend as ProviderBackend, { maxCostUsd: maxCost, ...(take('--model') ? { model: take('--model')! } : {}) })
      if (!made.ok) {
        fail(`${made.message}\n`)
        return 1
      }
      client = made.client
    }
    const loadedForMeasure = await loadProject(path)
    if (!loadedForMeasure.ok) {
      fail(`${loadedForMeasure.message}\n`)
      return 1
    }
    try {
      const only = take('--case')
      if (only && !loadedForMeasure.project.cases.some((c) => c.name === only)) {
        fail(`there is no case "${only}": the cases are ${loadedForMeasure.project.cases.map((c) => c.name).join(', ')}\n`)
        return 2
      }
      const m = await measureProject(loadedForMeasure.project, { client, runs, maxCostUsd: maxCost, ...(only ? { only: [only] } : {}) })
      write(`${formatMeasurement(m)}\n`)
      return 0
    } catch (e) {
      fail(`${e instanceof Error ? e.message : String(e)}\n`)
      return 1
    }
  }
  if (command === 'unpack' && path && argv.length === 3) {
    const r = await unpackFile(path, argv[2]!)
    ;(r.ok ? write : fail)(`${r.message}\n`)
    return r.ok ? 0 : 1
  }
  if ((command !== 'inspect' && command !== 'test' && command !== 'run') || !path || (command !== 'run' && argv.length > 2)) {
    fail(`${USAGE}\n`)
    return 2
  }
  const loaded = await loadProject(path)
  if (!loaded.ok) {
    fail(`${loaded.message}\n`)
    return 1
  }
  if (command === 'run') {
    try {
      return await runProjectApp(loaded.project, argv.slice(2))
    } catch (e) {
      fail(`${e instanceof Error ? e.message : String(e)}\n`)
      return 1
    }
  }
  if (command === 'inspect') {
    write(`${describeProject(loaded.project)}\n`)
    return 0
  }
  let results
  try {
    results = await runProjectCases(loaded.project)
  } catch (e) {
    fail(`${e instanceof Error ? e.message : String(e)}\n`)
    return 1
  }
  if (results.length === 0) {
    write('This project has no cases.\n')
    return 0
  }
  for (const r of results) {
    write(`${r.ok ? 'pass' : 'FAIL'}  ${r.name}\n`)
    for (const p of r.problems) write(`      ${p}\n`)
  }
  const failed = results.filter((r) => !r.ok).length
  write(failed === 0 ? `All ${results.length} cases pass.\n` : `${failed} of ${results.length} cases fail.\n`)
  if (failed > 0) {
    const standIns = standInFiles(loaded.project)
    if (standIns.length > 0) write(`Note: this design leaves ${standIns.join(', ')} for a person to write; here they are stand-ins, so a case that needs them can fail for that reason.\n`)
  }
  return failed === 0 ? 0 : 1
}

const entry = process.argv[1]
if (entry && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => { process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`); process.exit(1) })
}
