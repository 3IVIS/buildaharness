// The command line and what it shows: render.ts (what a person reads), cli.ts (commands over the app interface), main.ts, index.ts.
import type { ActionCode, ReturnedKey, Role } from './flow.js'
import type { Model } from './model.js'
import { Lines, importsUsed, oneLine, prop, str, type ImportCandidate } from './text.js'

const RUNTIME = '@buildaharness/runtime'
const NODE = '@buildaharness/app-node'

const finish = (header: string, code: string, candidates: ImportCandidate[]): string => {
  const imports = importsUsed(code, candidates).render()
  return `${header}\n\n${imports ? `${imports}\n\n` : ''}${code}\n`
}

// -- render.ts -----------------------------------------------------------------------------------------------------------------

const HELPERS = `/** Every name, reason and path may come from a file or a model: hidden characters become \\u{..}, and the result is one line free of terminal controls. */
export const show = (text: string): string => oneLine(escapeFileName(text))

const LEFT_OUT_SHOWN = 20

/** What a listing left out, with why; for the person only, never for a model. */
export function leftOut(skipped: { path: string; reason: string }[], truncated?: string): string[] {
  if (skipped.length === 0 && !truncated) return []
  return [
    ...(skipped.length ? [\`Left out (\${skipped.length}):\`] : []),
    ...skipped.slice(0, LEFT_OUT_SHOWN).map((s) => \`  \${show(s.path)}: \${show(s.reason)}\`),
    ...(skipped.length > LEFT_OUT_SHOWN ? [\`  ... and \${skipped.length - LEFT_OUT_SHOWN} more\`] : []),
    ...(truncated ? [\`The listing stopped early: \${show(truncated)}\`] : []),
  ]
}

export const ids = (label: string, list: string[]): string[] =>
  list.length ? [\`\${label} (\${list.length}): \${list.slice(0, 10).map(show).join(', ')}\${list.length > 10 ? ', ...' : ''}\`] : []

/** One kept record on one line: its id, then the other fields. */
export function recordLine(record: object, idField: string): string {
  const fields = Object.entries(record).filter(([key]) => key !== idField).map(([key, value]) => \`\${key} \${show(String(value))}\`)
  return \`  \${show(String((record as Record<string, unknown>)[idField]))}\${fields.length ? \`: \${fields.join(', ')}\` : ''}\`
}`

function linesFor(m: Model, a: ActionCode): string {
  if (a.chat) return `export function ${a.fn}Lines(r: ${a.Pascal}Result): string[] {\n  return chatLines(r)\n}`
  const find = (role: Role, of?: string): ReturnedKey | undefined => a.returns.find((r) => r.role === role && (of === undefined || r.of === of))
  const out: string[] = []
  const documents = find('documents')
  const written = find('judgeWritten')
  if (documents) {
    const k = `r.${documents.key}`
    out.push(`${k}.length ? \`\${${k}.length} document\${${k}.length === 1 ? '' : 's'}:\` : 'No documents found.',`, `...${k}.map((d) => \`  \${show(d.id)} (\${d.size} bytes)\`),`)
  }
  if (written) {
    const j = m.judgements.get(written.of!)!
    const done = find('judgeAlreadyDone')
    out.push(`\`Judged \${r.${written.key}.length}${done ? `, already judged \${r.${done.key}.length}` : ''}.\`,`)
    out.push(`...r.${written.key}.map((v) => recordLine(v, ${str(j.def.id_field)})),`)
  }
  const notJudged = find('judgeNotJudged')
  if (notJudged) out.push(`...r.${notJudged.key}.map((n) => \`  not judged: \${show(n.id)}: \${show(n.reason)}\`),`)
  const unanswered = find('judgeUnanswered')
  if (unanswered) out.push(`...ids('No usable answer', r.${unanswered.key}),`)
  const failed = find('judgeFailed')
  if (failed) out.push(`...ids('The call failed', r.${failed.key}),`)
  const first = find('judgeFirstError')
  if (first) out.push(`...(r.${first.key} ? [\`First error (\${r.${first.key}.kind.replace('_', ' ')}): \${show(r.${first.key}.message)}\`] : []),`)
  const notAsked = find('judgeNotAsked')
  if (notAsked) out.push(`...ids('Not asked', r.${notAsked.key}),`)
  const written2 = find('reportWritten')
  if (written2) out.push(`\`Report written: \${show(r.${written2.key})}\`,`)
  const answered = find('reportAnswered')
  const listed = find('reportListed')
  if (answered) out.push(`\`\${r.${answered.key}} with an answer${listed ? `, \${r.${listed.key}} listed` : ''}.\`,`)
  const noAnswer = find('reportUnanswered')
  if (noAnswer) out.push(`\`Items with no answer yet: \${r.${noAnswer.key}}.\`,`)
  const cut = find('reportTruncated')
  if (cut) out.push(`...(r.${cut.key} ? ['The report was cut: it was too long.'] : []),`)
  for (const o of a.returns.filter((x) => x.role === 'customOutput')) {
    out.push(o.optional ? `...(r.${o.key} !== undefined ? [\`${o.key}: \${show(String(r.${o.key}))}\`] : []),` : `\`${o.key}: \${show(String(r.${o.key}))}\`,`)
  }
  const skipped = find('listSkipped')
  const truncated = find('listTruncated')
  if (skipped || truncated) out.push(`...leftOut(${skipped ? `r.${skipped.key}` : '[]'}, ${truncated ? `r.${truncated.key}` : 'undefined'}),`)
  if (a.decision?.operation === 'move') {
    out.push('...(r.reason ? [r.reason] : []),', '...r.notPlanned.map((n) => `Not planned: ${show(n.id)}: ${oneLine(n.reason)}`),', "...(r.waiting ? [`${r.waiting} more are waiting for the next move.`] : []),")
  } else if (a.decision?.operation === 'undo') out.push('...(r.reason ? [r.reason] : []),')
  const status = find('judgeStatus')
  const lines = new Lines()
  if (status) {
    const cap = m.d.model?.cap_setting ?? 'cap'
    lines.block(`const ending = {`, () => {
      lines.push(
        "complete: '',",
        `stopped: ${str(`Stopped before every batch was sent. Run ${a.name} again to carry on.`)},`,
        `aborted: ${str(`Stopped at once. Run ${a.name} again to carry on.`)},`,
        "budget_exhausted: 'Stopped: the budget for model calls was used up.',",
        `spend_cap: ${str(`Stopped: the spending cap was reached. Raise it with: config set ${cap} <dollars>`)},`,
      )
    }, `}[r.${status.key}]`)
    out.push('...(ending ? [ending] : []),')
  }
  const body = new Lines()
  body.block(`export function ${a.fn}Lines(${out.length || status ? 'r' : '_r'}: ${a.Pascal}Result): string[] {`, () => {
    if (status) body.push(lines.toString())
    if (out.length === 0) body.push('return []')
    else body.block('return [', () => body.push(...out), ']')
  })
  return body.toString()
}

export function renderFile(m: Model, actions: ActionCode[], header: string): string {
  const parts = [HELPERS, ...actions.map((a) => linesFor(m, a))]
  const candidates: ImportCandidate[] = [
    { module: RUNTIME, name: 'escapeFileName' },
    { module: RUNTIME, name: 'oneLine' },
    { module: './chat.js', name: 'chatLines' },
    ...actions.map((a): ImportCandidate => ({ module: `./actions/${a.name}.js`, name: `${a.Pascal}Result`, type: true })),
  ]
  return finish(header, parts.join('\n\n'), candidates)
}

// -- cli.ts --------------------------------------------------------------------------------------------------------------------

type Prop = { type: string; description?: string }

function commandOptions(inputs: Record<string, Prop>): string {
  const entries = Object.entries(inputs)
  if (entries.length === 0) return ''
  return `, options: { ${entries.map(([key, p]) => `${prop(key)}: { type: ${p.type === 'boolean' ? "'boolean'" : "'string'"}, help: ${str(p.description ?? key)} }`).join(', ')} }`
}

export function cliFile(m: Model, actions: ActionCode[], header: string): string {
  const d = m.d
  const inputsOf = (a: ActionCode): Record<string, Prop> => a.inputs
  const code = new Lines()
  code.block('const ARGS: ArgSpec = {', () => {
    code.push('name: IDENTITY.id,', 'version: IDENTITY.version,', `summary: ${str(oneLine(d.identity.name))},`)
    code.block('commands: {', () => {
      for (const a of actions) {
        const help = a.description ?? `run ${a.name}`
        code.push(`${prop(a.name)}: { help: ${str(oneLine(help))}${commandOptions(inputsOf(a))} },`)
      }
      if (d.chat_app && d.commands) code.push("help: { help: 'List the commands' },")
      code.push("config: { help: 'config get [key]  |  config set <key> <value>' },")
      if (m.hasFeatures) code.push("features: { help: 'features list | on <id> | off <id> | set <id> <value> | reset [id]' },")
    }, '},')
  }, '}')
  code.blank()
  code.push('/** What each command passes to its action, from the options typed. */')
  const chat = d.chat_app !== undefined
  code.block(`const INPUTS: Record<string, (options: Record<string, string | boolean | undefined>${chat ? ', words: string[]' : ''}) => unknown> = {`, () => {
    for (const a of actions) {
      const entries = Object.entries(inputsOf(a))
      if (entries.length === 0) {
        code.push(`${prop(a.name)}: () => ({}),`)
        continue
      }
      const fields = entries.map(([key, p], i) => {
        const o = `options${/^[A-Za-z_$][\w$]*$/.test(key) ? `.${key}` : `[${str(key)}]`}`
        if (p.type === 'boolean') return `${prop(key)}: ${o} === true`
        const value = p.type === 'string' ? o : `Number(${o})`
        // The first input of a chat action may be given as the words after the command: `ask what is in my notes`, `approve <id>`.
        if (a.chat && i === 0) {
          const given = p.type === 'string' ? (['ask', 'plan-add', 'goal-add'].includes(a.name) ? 'words.join(\' \')' : 'words[0]') : 'Number(words[0])'
          return `...(typeof ${o} === 'string' ? { ${prop(key)}: ${value} } : words.length ? { ${prop(key)}: ${given} } : {})`
        }
        return `...(typeof ${o} === 'string' ? { ${prop(key)}: ${value} } : {})`
      })
      code.push(`${prop(a.name)}: (options${a.chat ? ', words' : ''}) => ({ ${fields.join(', ')} }),`)
    }
  }, '}')
  code.blank()
  code.push(
    'export interface CliOptions extends Pick<CliHostOptions, ' + "'input' | 'output' | 'env' | 'nonInteractive'" + '> {',
    '  argv: string[]',
    '  platform: Platform',
    '}',
    '',
  )
  const folders = [...m.ports.values()]
  const undoAction = actions.filter((a) => a.decision?.operation === 'undo')
  const hint = undoAction.length === 1 ? `{ undoHint: ${str(`To put them back: ${undoAction[0]!.name}.`)} }` : ''
  code.push('/** Exit code: 0 done, 1 failed or stopped, 2 the command was not understood or not possible to start. */')
  code.block('export async function runCli(o: CliOptions): Promise<number> {', () => {
    code.push('const out = o.output ?? process.stdout')
    code.push('const say = (text: string): void => void out.write(`${stripTerminalControls(text)}\\n`)')
    code.push('const parsed = parseCommandLine(o.argv, ARGS)')
    code.push("if (parsed.kind === 'help') return say(commandLineHelp(ARGS)), 0", "if (parsed.kind === 'version') return say(ARGS.version), 0", "if (parsed.kind === 'error') return say(`${parsed.message}\\nTry --help.`), 2", 'if (!parsed.command) return say(commandLineHelp(ARGS)), 2', '')
    if (d.chat_app && d.commands) code.push(d.commands.cli_help === 'invocation' ? "if (parsed.command === 'help') return say(commandLineHelp(ARGS)), 0" : "if (parsed.command === 'help') return helpLines('cli').forEach(say), 0", '')
    code.push('const env = o.env ?? process.env', 'const store = jsonConfigStore<Config>(o.platform.configFile, { warn: say })')
    code.push("const fromEnv = settings.fromEnv(env, 'cli')", 'fromEnv.warnings.forEach(say)', 'const { config, overridden } = settings.resolve(await store.load(), fromEnv.values)', '')
    code.push("if (parsed.command === 'config') return configCommand(say, parsed.words, config, overridden, store)")
    if (m.hasFeatures) {
      code.push("if (parsed.command === 'features') {", '  const result = await featuresCommand(createAppFeatures(o.platform.settings, env), parsed.words)', '  result.lines.forEach(say)', '  return result.code', '}')
    }
    code.push('')
    code.push('const invalid = settings.invalid(config)', "if (invalid.length) return say(`These settings must be above zero: ${invalid.join(', ')}.`), 2")
    if (d.config?.rules) code.push('const problem = configProblem(config)', 'if (problem) return say(`${problem}\\nChange it with: ${IDENTITY.id} config set <key> <value>`), 2')
    for (const p of folders) {
      const setting = p.port.root_setting
      const value = `config.${setting}`
      code.push(`if (!${value}) return say(${'`No folder is set. Run: ${IDENTITY.id} config set '}${setting} <path>${'`'}), 2`)
      code.push(`const ${p.rootFn}Stat = await o.platform.fs.stat?.(${value})`, `if (!${p.rootFn}Stat?.isDirectory) return say(${'`${show('}${value})} is not a folder.${'`'}), 2`)
    }
    code.blank()
    code.push('let host: CliHost', 'try {')
    code.push('  host = createCliHost({ identity: IDENTITY, input: o.input, output: o.output, env, nonInteractive: o.nonInteractive })')
    code.push('} catch (e) {', '  if (e instanceof StartupError) return say(e.message), 2', '  throw e', '}')
    code.block('try {', () => {
      code.push(m.hasFeatures ? 'const app = createApp(config, { ...o.platform, env })' : 'const app = createApp(config, o.platform)')
      code.push(`return await runAction(host, app.session, parsed.command, INPUTS[parsed.command]?.(parsed.options${chat ? ', parsed.words' : ''}) ?? {})`)
    }, '} finally {')
    code.push('  host.close()', '}')
  })
  code.blank()
  // With one setting `key` is narrowed to that one name, so `{ [key]: value }` is `{ name: unknown }` and no longer fits `Partial<Config>`
  // (with two or more it is an index signature, which does). Designs with more settings keep the text they always had.
  const patch = Object.keys(d.settings).length < 2 ? '{ [key]: value } as Partial<Config>' : '{ [key]: value }'
  code.push(
    'async function configCommand(',
    '  say: (text: string) => void,',
    '  words: string[],',
    '  config: Config,',
    '  overridden: ReadonlySet<keyof Config>,',
    '  store: ReturnType<typeof jsonConfigStore<Config>>,',
    '): Promise<number> {',
    '  const [verb, key, ...rest] = words',
    '  const known = (name: string | undefined): name is keyof Config => name !== undefined && (settings.keys as string[]).includes(name)',
    "  if (verb === 'get' && (key === undefined || known(key))) {",
    '    // Secrets are masked by the settings table; a single key is shown the same way.',
    "    const lines = settings.format(config, overridden).split('\\n')",
    "    say(key === undefined ? lines.join('\\n') : (lines.find((l) => l.trimStart().startsWith(key)) ?? ''))",
    '    return 0',
    '  }',
    "  if (verb === 'set' && known(key) && rest.length > 0) {",
    '    try {',
    "      const value = settings.parse(key, rest.join(' '))",
    `      settings.validate(${patch}, config)`,
    `      await store.save(${patch})`,
    '      say(`${key} is set.`)',
    '      return 0',
    '    } catch (e) {',
    '      if (e instanceof SettingError) return say(e.message), 2',
    '      throw e',
    '    }',
    '  }',
    "  say(`Usage: ${IDENTITY.id} config get [key] | config set <key> <value>\\nKeys: ${settings.keys.join(', ')}`)",
    '  return 2',
    '}',
    '',
    '/** Runs one action, shows what it reports, and takes every decision it staged to the person. */',
    'async function runAction(host: CliHost, session: AppSession, command: string, input: unknown): Promise<number> {',
    '  const { outcome, decisions } = await runAppJob(host, session.start(command, input))',
    "  if (outcome.status !== 'done') return 1",
    '  const lines: Record<string, () => string[]> = {',
  )
  for (const a of actions) code.push(`    ${prop(a.name)}: () => ${a.fn}Lines(outcome.result as ${a.Pascal}Result),`)
  code.push(
    '  }',
    '  for (const line of lines[command]?.() ?? []) host.print(line)',
    "  let code = (outcome.result as { status?: string }).status === 'spend_cap' ? 1 : 0",
    `  for (const decision of decisions) code = Math.max(code, (await reviewDecision(host, session, decision${hint ? `, ${hint}` : ''})).status === 'done' ? 0 : 1)`,
    '  return code',
    '}',
  )
  const candidates: ImportCandidate[] = [
    ...['StartupError', 'commandLineHelp', 'createCliHost', 'jsonConfigStore', 'parseCommandLine', 'reviewDecision', 'runAppJob', 'stripTerminalControls'].map((name) => ({ module: NODE, name })),
    ...['ArgSpec', 'CliHost', 'CliHostOptions'].map((name) => ({ module: NODE, name, type: true })),
    { module: RUNTIME, name: 'SettingError' },
    { module: RUNTIME, name: 'AppSession', type: true },
    { module: './app.js', name: 'createApp' },
    { module: './commands.js', name: 'helpLines' },
    { module: './features.js', name: 'createAppFeatures' },
    { module: './features.js', name: 'featuresCommand' },
    { module: './identity.js', name: 'IDENTITY' },
    { module: './ports.js', name: 'Platform', type: true },
    { module: './settings.js', name: 'settings' },
    { module: './settings.js', name: 'configProblem' },
    { module: './settings.js', name: 'Config', type: true },
    { module: './render.js', name: 'show' },
    ...actions.map((a): ImportCandidate => ({ module: './render.js', name: `${a.fn}Lines` })),
    ...actions.map((a): ImportCandidate => ({ module: `./actions/${a.name}.js`, name: `${a.Pascal}Result`, type: true })),
  ]
  return finish(header, code.toString(), candidates)
}

export function mainFile(header: string): string {
  return `#!/usr/bin/env node\n${header}\n\nimport { runCli } from './cli.js'\nimport { nodePlatform } from './node-ports.js'\n\nprocess.exitCode = await runCli({ argv: process.argv.slice(2), env: process.env, platform: nodePlatform() })\n`
}

export function indexFile(m: Model, header: string): string {
  const recordOps = Object.keys(m.d.record_ops ?? {}).length ? "export { createAppRecordOps, recordOpsTable, type RecordOpsContext } from './record-ops.js'\n" : ''
  const features = m.hasFeatures ? "export { FEATURES, featureBudget, featureMode, featureOn, loadFeatureSet, type FeatureId, type FeatureSet } from './features.js'\n" : ''
  return `${header}\n\nexport { createApp, type App } from './app.js'\nexport { runCli, type CliOptions } from './cli.js'\n${features}export { IDENTITY } from './identity.js'\nexport { settings, type Config } from './settings.js'\nexport { nodePlatform } from './node-ports.js'\nexport type { Platform } from './ports.js'\n${recordOps}`
}
