// The command line over the app interface: `doc-triage review [--again] | list | move | undo | config get|set`.
import {
  StartupError,
  commandLineHelp,
  createCliHost,
  jsonConfigStore,
  oneLine,
  parseCommandLine,
  stripTerminalControls,
  type ArgSpec,
  type CliHost,
  type CliHostOptions,
} from '@buildaharness/app-node'
import { SettingError, type AppJob, type AppSession, type Decision } from '@buildaharness/runtime'
import { createApp } from './app.js'
import { IDENTITY } from './identity.js'
import type { Platform } from './ports.js'
import { appliedLines, formatDecision, listLines, planMoveLines, progressLine, reviewLines, show, undoLines } from './render.js'
import { settings, type Config } from './settings.js'
import type { ListResult } from './actions/list.js'
import type { PlanMoveResult } from './actions/plan-move.js'
import type { ReviewResult } from './actions/review.js'
import type { UndoResult } from './actions/undo.js'

const ARGS: ArgSpec = {
  name: IDENTITY.id,
  version: IDENTITY.version,
  summary: 'find the documents in a folder that need action',
  commands: {
    review: { help: 'judge which documents need action (only new or changed ones)', options: { again: { type: 'boolean', help: 'judge documents that already have an answer too' } } },
    list: { help: 'show the documents found, and what was left out' },
    move: { help: 'move the documents that need action into needs-action/, once you approve' },
    undo: { help: 'move the last move back, once you approve' },
    config: { help: 'config get [key]  |  config set <key> <value>' },
  },
}

export interface CliOptions extends Pick<CliHostOptions, 'input' | 'output' | 'env' | 'nonInteractive'> {
  argv: string[]
  platform: Platform
}

/** Exit code: 0 done, 1 failed or stopped, 2 the command was not understood or not possible to start. */
export async function runCli(o: CliOptions): Promise<number> {
  const out = o.output ?? process.stdout
  const say = (text: string): void => void out.write(`${stripTerminalControls(text)}\n`)
  const parsed = parseCommandLine(o.argv, ARGS)
  if (parsed.kind === 'help') return say(commandLineHelp(ARGS)), 0
  if (parsed.kind === 'version') return say(ARGS.version), 0
  if (parsed.kind === 'error') return say(`${parsed.message}\nTry --help.`), 2
  if (!parsed.command) return say(commandLineHelp(ARGS)), 2

  const env = o.env ?? process.env
  const store = jsonConfigStore<Config>(o.platform.configFile, { warn: say })
  const fromEnv = settings.fromEnv(env, 'cli')
  fromEnv.warnings.forEach(say)
  const { config, overridden } = settings.resolve(await store.load(), fromEnv.values)

  if (parsed.command === 'config') return configCommand(say, parsed.words, config, overridden, store)

  const invalid = settings.invalid(config)
  if (invalid.length) return say(`These settings must be above zero: ${invalid.join(', ')}.`), 2
  if (!config.folder) return say(`No folder is set. Run: ${IDENTITY.id} config set folder <path>`), 2
  const folder = await o.platform.fs.stat?.(config.folder)
  if (!folder?.isDirectory) return say(`${show(config.folder)} is not a folder.`), 2

  let host: CliHost
  try {
    host = createCliHost({ identity: IDENTITY, input: o.input, output: o.output, env, nonInteractive: o.nonInteractive })
  } catch (e) {
    if (e instanceof StartupError) return say(e.message), 2
    throw e
  }
  try {
    const app = createApp(config, o.platform)
    return await runAction(host, app.session, parsed.command, parsed.command === 'review' ? { again: parsed.options.again === true } : {})
  } finally {
    host.close()
  }
}

async function configCommand(
  say: (text: string) => void,
  words: string[],
  config: Config,
  overridden: ReadonlySet<keyof Config>,
  store: ReturnType<typeof jsonConfigStore<Config>>,
): Promise<number> {
  const [verb, key, ...rest] = words
  const known = (name: string | undefined): name is keyof Config => name !== undefined && (settings.keys as string[]).includes(name)
  if (verb === 'get' && (key === undefined || known(key))) {
    // Secrets are masked by the settings table; a single key is shown the same way.
    const lines = settings.format(config, overridden).split('\n')
    say(key === undefined ? lines.join('\n') : (lines.find((l) => l.trimStart().startsWith(key)) ?? ''))
    return 0
  }
  if (verb === 'set' && known(key) && rest.length > 0) {
    try {
      const value = settings.parse(key, rest.join(' '))
      settings.validate({ [key]: value }, config)
      await store.save({ [key]: value })
      say(`${key} is set.`)
      return 0
    } catch (e) {
      if (e instanceof SettingError) return say(e.message), 2
      throw e
    }
  }
  say(`Usage: ${IDENTITY.id} config get [key] | config set <key> <value>\nKeys: ${settings.keys.join(', ')}`)
  return 2
}

/** Runs one action, shows what it reports, and takes every decision it staged to the person. */
async function runAction(host: CliHost, session: AppSession, command: string, input: unknown): Promise<number> {
  const job = session.start(command, input)
  const decisions: Decision[] = []
  const outcome = await watch(host, job, (d) => decisions.push(d))
  if (outcome.status === 'stopped') return host.print('Stopped.'), 1
  if (outcome.status === 'failed') return host.print(`Failed: ${oneLine(outcome.message)}`), 1
  const lines: Record<string, () => string[]> = {
    review: () => reviewLines(outcome.result as ReviewResult),
    list: () => listLines(outcome.result as ListResult),
    move: () => planMoveLines(outcome.result as PlanMoveResult),
    undo: () => undoLines(outcome.result as UndoResult),
  }
  for (const line of lines[command]?.() ?? []) host.print(line)
  let code = (outcome.result as { status?: string }).status === 'spend_cap' ? 1 : 0
  for (const decision of decisions) code = Math.max(code, await decide(host, session, decision))
  return code
}

/** Shows progress while the job runs. Ctrl+C asks it to stop after the current step; a second one stops it at once. */
async function watch(host: CliHost, job: AppJob, onDecision: (d: Decision) => void) {
  let last = ''
  let asked = false
  const unsubscribe = job.subscribe((e) => {
    if (e.kind === 'decision') return onDecision(e.request)
    const line = progressLine(e)
    if (line !== undefined && line !== last) host.print(line)
    last = line ?? last
  })
  const release = host.onInterrupt(() => {
    job.stop(asked ? 'hard' : 'soft')
    asked = true
  })
  try {
    return await job.done
  } finally {
    release()
    unsubscribe()
  }
}

/** How often a decision that changed is shown again before giving up. */
const MAX_ASKS = 3

/**
 * Shows a decision as it is now and applies it only on a yes to what was shown. With nobody to ask (no terminal, or
 * `DOCTRIAGE_NON_INTERACTIVE_APPROVAL=decline`) it is declined. If it changed meanwhile the new one is shown instead.
 */
async function decide(host: CliHost, session: AppSession, first: Decision): Promise<number> {
  let decision = first
  for (let attempt = 1; attempt <= MAX_ASKS; attempt++) {
    host.print(formatDecision(decision))
    let items: string[] | undefined
    let approve = false
    const shown = decision.items ?? []
    if (shown.length > 1 && !host.nonInteractive) {
      const typed = await host.ask('Numbers to leave out (comma-separated, Enter for none): ')
      const numbers = (typed ?? '').split(/[\s,]+/).filter(Boolean).map(Number)
      if (typed === undefined || numbers.some((n) => !Number.isInteger(n) || n < 1 || n > shown.length)) {
        host.print('Nothing was approved.')
      } else {
        items = shown.filter((_, i) => !numbers.includes(i + 1)).map((item) => item.id)
        approve = items.length > 0
      }
    } else {
      approve = (await host.yesNo('Approve? (y/N) ')) === 'yes'
    }
    let next: Decision | undefined
    const answer = session.resolve(decision.id, { choice: approve ? 'approve' : 'decline', fingerprint: decision.fingerprint, ...(items ? { items } : {}) })
    answer.subscribe((e) => {
      if (e.kind === 'decision') next = e.request
    })
    const outcome = await answer.done
    if (outcome.status === 'done') {
      for (const line of appliedLines(outcome.result)) host.print(line)
      return 0
    }
    host.print(outcome.status === 'failed' ? `Not done: ${oneLine(outcome.message)}` : 'Stopped.')
    if (!next) return 1
    decision = next
  }
  return 1
}
