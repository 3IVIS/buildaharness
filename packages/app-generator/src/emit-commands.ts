// What a design's `commands` become: src/commands.ts (the command table with which surface has each command, the help and dispatch keys derived from
// it, the providers a person may bring a key for, the first-run flow, and the consent gate) and test/commands.test.ts. The handlers of the commands
// are the surfaces' own: they read the table, and a test fails when a surface and the table disagree. Nothing is written for a design without `commands`.
import type { AppDesign } from '@buildaharness/flow-spec/design'
import { RT, assemble, lit, type SectionFile, type, value } from './section-support.js'
import { Lines, str } from './text.js'

const COMMAND_HELPERS = `/** The rows a surface has, in table order. */
export const commandsOf = (surface: Surface): CommandRow<Surface>[] => commandsFor(COMMANDS, surface)

/** Every key a surface must handle: the first word of each command it has, and the aliases. */
export const dispatchKeys = (surface: Surface): string[] => dispatchKeysFor(COMMANDS, surface)

/** The command a typed line runs, or undefined for an ordinary message. */
export const parseCommand = (line: string, surface?: Surface): CommandMatch<Surface> | undefined => matchCommand(COMMANDS, line, surface)

/** What the table is wrong about (a repeated name, an alias that is another key, a missing reason); empty when it is sound. */
export const commandProblems = (): string[] => checkCommandTable(COMMANDS)

/** One line per command for a surface's help: its usage, then what it does. */
export function helpLines(surface: Surface): string[] {
  const rows = commandsOf(surface)
  const width = Math.max(0, ...rows.map((r) => r.usage.length))
  return rows.map((r) => \`  \${r.usage.padEnd(width)}  \${r.description}\`)
}`

const HANDLER_HELPERS = `export type CommandHandlerName = (typeof COMMAND_HANDLER_NAMES)[keyof typeof COMMAND_HANDLER_NAMES]

/** What a handler is given: the words after the command, and the matched row. It answers the lines to show, or nothing. */
export type CommandHandler = (args: string, match: CommandMatch<Surface>) => Promise<readonly string[] | void> | readonly string[] | void

/** The functions the app supplies: one for every handler the table names. */
export type CommandHandlers = Record<CommandHandlerName, CommandHandler>

/** What typing a line did: it is no command, it is a command with no handler (the surface's own), or the handler ran and these are its lines. */
export type CommandRun = { status: 'none' } | { status: 'unhandled'; command: string } | { status: 'ran'; command: string; handler: string; lines: readonly string[] }

/** Finds the command a typed line runs for a surface and calls the handler its row names. */
export async function runCommand(line: string, surface: Surface, handlers: CommandHandlers): Promise<CommandRun> {
  const match = parseCommand(line, surface)
  if (!match) return { status: 'none' }
  const handler = (COMMAND_HANDLER_NAMES as Readonly<Record<string, CommandHandlerName | undefined>>)[match.row.name]
  if (!handler) return { status: 'unhandled', command: match.row.name }
  const lines = await handlers[handler](match.args, match)
  return { status: 'ran', command: match.row.name, handler, lines: lines ?? [] }
}`

const FIRST_RUN_HELPERS = `const providerOf = (id: string): Provider => {
  const provider = PROVIDERS.find((p) => p.id === id)
  if (!provider) throw new Error(\`"\${id}" is not one of the providers (\${PROVIDERS.map((p) => p.id).join(', ')})\`)
  return provider
}

/** An offline check of a pasted key: null when it looks right, else what to tell the person. */
export const checkKey = (providerId: string, raw: string): string | null => checkApiKeyFormat(providerOf(providerId), cleanApiKey(raw))

/** Asks the provider whether the key is accepted. A provider without a free check says so: the key is tried on the first message. */
export async function testKey(providerId: string, key: string, fetchImpl: typeof fetch = fetch): Promise<KeyTestResult> {
  const provider = providerOf(providerId)
  if (!provider.test) return { status: 'unverified', message: \`\${provider.name} has no free check for a key, so it will be tried on your first message.\` }
  return testApiKey({ name: provider.name, test: provider.test }, key, fetchImpl)
}`

export function commandsFile(d: Pick<AppDesign, 'commands'>, header: string): string {
  const c = d.commands!
  const code = new Lines()
  code.push(`export const SURFACES = ${lit(c.surfaces)} as const`, 'export type Surface = (typeof SURFACES)[number]', '')
  code.push('/** The commands a person types, and which surface has each. */')
  code.block('export const COMMANDS: readonly CommandRow<Surface>[] = [', () => {
    for (const r of c.table) {
      const parts = [`name: ${str(r.name)}`, `usage: ${str(r.usage)}`, `description: ${str(r.description)}`]
      if (r.aliases?.length) parts.push(`aliases: [${r.aliases.map(str).join(', ')}]`)
      parts.push(`surfaces: ${str(r.surfaces)} as CommandRow<Surface>['surfaces']`)
      if (r.reason) parts.push(`reason: ${str(r.reason)}`)
      code.push(`{ ${parts.join(', ')} },`)
    }
  }, ']')
  code.blank()
  code.push(COMMAND_HELPERS, '')
  const handled = c.table.filter((r) => r.handler)
  if (handled.length) {
    code.push('/** The handler each command names. The app supplies the functions (`CommandHandlers`); the generated code finds the command and calls the one it names. */')
    code.block('export const COMMAND_HANDLER_NAMES = {', () => handled.forEach((r) => code.push(`${str(r.name)}: ${str(r.handler!)},`)), '} as const')
    code.blank()
    code.push(HANDLER_HELPERS, '')
  }
  if (c.providers) {
    code.push('/** A provider as the first run and the key check read it: the key test is optional. */', 'export type Provider = FirstRunProvider & Omit<KeyProvider, \'test\'> & { test?: KeyProvider[\'test\'] }', '')
    code.push('/** The providers a person may bring a key for: how their keys look, how to get one, and a free request that checks it. */')
    code.block('export const PROVIDERS: readonly Provider[] = [', () => {
      for (const p of c.providers!) {
        code.block('{', () => {
          code.push(`id: ${str(p.id)},`, `name: ${str(p.name)},`, `blurb: ${str(p.blurb)},`, `keyPrefix: ${str(p.key_prefix)},`, `steps: ${lit(p.steps)},`)
          code.push(`rule: { prefix: ${str(p.key_prefix)}, ${p.rejects?.length ? `rejects: ${lit(p.rejects)}, ` : ''}wrongMessage: ${str(p.wrong_message)} },`)
          if (p.test) code.push(`test: ${lit(p.test)},`)
        }, '},')
      }
    }, ']')
    code.blank()
    code.push(FIRST_RUN_HELPERS, '')
  }
  if (c.first_run) {
    const f = c.first_run
    const fill = (lines: readonly string[]): string => `${lit(lines)}.map((l) => l.replaceAll('{provider}', who))`
    code.push('/** The first run: choose a provider, paste a key, check it, save the choice. */')
    code.block('export const FIRST_RUN: FirstRunOptions = {', () => {
      code.push('providers: PROVIDERS,')
      code.block('copy: {', () => {
        code.push(`appName: ${str(f.copy.app_name)},`, `welcome: ${lit(f.copy.welcome)},`, `skipped: ${lit(f.copy.skipped)},`, `noKey: (who) => ${fill(f.copy.no_key)},`, `saved: (who) => ${fill(f.copy.saved)},`)
      }, '},')
      code.push(`patchFor: (providerId, key) => ({ ${str(f.backend_setting)}: providerId, ${str(f.key_setting)}: key }),`)
      if (f.max_key_attempts) code.push(`maxKeyAttempts: ${f.max_key_attempts},`)
    }, '}')
    code.blank()
    code.push('/** Runs the first run over the surface\'s prompt: \`save\` gets the settings to keep (the chosen provider and the key), and is called only when a key was accepted. */', 'export const runFirstRunFlow = (io: FirstRunIo): ReturnType<typeof runFirstRun> => runFirstRun(FIRST_RUN, io)', '')
  }
  if (c.consent) {
    code.push(`/** The version of the terms. A new version asks once more. */`, `export const CONSENT_VERSION = ${str(c.consent.version)}`, '')
    code.push('/** Shows the terms when this version has not been accepted and the session can be asked, then records the yes. True when it was shown and accepted. */', 'export const gateConsent = (store: ConsentStore, canAsk: boolean, show: () => Promise<void>): Promise<boolean> => runConsentGate({ store, version: CONSENT_VERSION, canAsk, show })', '')
  }
  return assemble(header, code.toString(), [
    value(RT, 'checkApiKeyFormat'), value(RT, 'checkCommandTable'), value(RT, 'cleanApiKey'), value(RT, 'commandsFor'), value(RT, 'dispatchKeysFor'), value(RT, 'matchCommand'), value(RT, 'runConsentGate'), value(RT, 'runFirstRun'), value(RT, 'testApiKey'),
    type(RT, 'CommandMatch'), type(RT, 'CommandRow'), type(RT, 'ConsentStore'), type(RT, 'FirstRunIo'), type(RT, 'FirstRunOptions'), type(RT, 'FirstRunProvider'), type(RT, 'KeyProvider'), type(RT, 'KeyTestResult'),
  ])
}

export function commandsTestFile(d: Pick<AppDesign, 'commands'>, header: string): string {
  const c = d.commands!
  const code = new Lines()
  const only = c.table.filter((r) => r.surfaces !== 'both')
  const handled = c.table.filter((r) => r.handler)
  code.block("describe('commands', () => {", () => {
    code.block("it('the table is sound, and every command is on the surfaces it says', () => {", () => {
      code.push(
        'expect(commandProblems()).toEqual([])',
        `expect(COMMANDS.map((r) => r.name)).toEqual(${lit(c.table.map((r) => r.name))})`,
        'for (const surface of SURFACES) {',
        '  const keys = dispatchKeys(surface)',
        '  for (const row of commandsOf(surface)) expect(keys).toContain(row.name.split(\' \')[0])',
        '  expect(helpLines(surface)).toHaveLength(commandsOf(surface).length)',
        '}',
      )
      for (const r of only) {
        const surface = r.surfaces.replace(/-only$/, '')
        code.push(`expect(commandsOf(${str(surface)}).map((x) => x.name)).toContain(${str(r.name)})`)
        for (const other of c.surfaces.filter((s) => s !== surface)) code.push(`expect(commandsOf(${str(other)}).map((x) => x.name)).not.toContain(${str(r.name)})`)
      }
    }, '})')
    code.blank()
    code.block("it('a typed line finds its command, longest name first, by alias too, and an ordinary message is no command', () => {", () => {
      const first = c.table[0]!
      code.push(`expect(parseCommand(${str(`${first.name} some words`)})).toMatchObject({ row: { name: ${str(first.name)} }, args: 'some words' })`)
      const aliased = c.table.find((r) => r.aliases?.length)
      if (aliased) code.push(`expect(parseCommand(${str(aliased.aliases![0]!)})?.row.name).toBe(${str(aliased.name)})`)
      const multi = c.table.find((r) => r.name.includes(' '))
      if (multi) code.push(`expect(parseCommand(${str(`${multi.name} 3`)})?.row.name).toBe(${str(multi.name)})`)
      code.push("expect(parseCommand('hello there')).toBeUndefined()", "expect(parseCommand('/no-such-command')).toBeUndefined()")
      if (only[0]) code.push(`expect(parseCommand(${str(only[0].name)}, ${str(c.surfaces.find((s) => s !== only[0]!.surfaces.replace(/-only$/, '')) ?? c.surfaces[0]!)})).${c.surfaces.length > 1 ? 'toBeUndefined()' : 'toBeDefined()'}`)
    }, '})')
    if (handled.length) {
      const h = handled[0]!
      code.blank()
      code.block("it('a command runs the handler its row names, with the words after it; a command with no handler and a plain message are left to the surface', async () => {", () => {
        code.push(
          'const calls: [string, string][] = []',
          `const handlers = Object.fromEntries(Object.values(COMMAND_HANDLER_NAMES).map((name) => [name, async (args: string) => { calls.push([name, args]); return [\`ran \${name}\`] }])) as unknown as CommandHandlers`,
          `const surface = ${str(h.surfaces === 'both' ? c.surfaces[0]! : h.surfaces.replace(/-only$/, ''))}`,
          `expect(await runCommand(${str(`${h.name} some words`)}, surface, handlers)).toEqual({ status: 'ran', command: ${str(h.name)}, handler: ${str(h.handler!)}, lines: [${str(`ran ${h.handler!}`)}] })`,
          `expect(calls).toEqual([[${str(h.handler!)}, 'some words']])`,
          "expect(await runCommand('hello there', surface, handlers)).toEqual({ status: 'none' })",
        )
        const bare = c.table.find((r) => !r.handler && (r.surfaces === 'both' || r.surfaces === `${h.surfaces === 'both' ? c.surfaces[0]! : h.surfaces.replace(/-only$/, '')}-only`))
        if (bare) code.push(`expect(await runCommand(${str(bare.name)}, surface, handlers)).toEqual({ status: 'unhandled', command: ${str(bare.name)} })`)
      }, '})')
    }
    if (c.providers) {
      const p = c.providers[0]!
      const good = `${p.key_prefix}${'abcdefgh.'.repeat(3) + 'ij'}`
      code.blank()
      code.block("it('a pasted key is cleaned and checked for its shape before anything is sent', () => {", () => {
        code.push(`expect(checkKey(${str(p.id)}, ${str(`  "${good}"\n`)})).toBeNull()`, `expect(checkKey(${str(p.id)}, '')).toMatch(/Nothing was pasted/)`, `expect(checkKey(${str(p.id)}, 'short')).not.toBeNull()`, `expect(() => checkKey('nobody', 'x')).toThrow(/not one of the providers/)`)
      }, '})')
      code.blank()
      code.block("it('a key is checked live where the provider has a free check, and a failure to reach it never blocks', async () => {", () => {
        code.push(`const ok = (async () => new Response('{}', { status: 200 })) as unknown as typeof fetch`, `const refused = (async () => new Response('no', { status: 401 })) as unknown as typeof fetch`, `const down = (async () => { throw new Error('offline') }) as unknown as typeof fetch`)
        if (p.test) code.push(`expect(await testKey(${str(p.id)}, ${str(good)}, ok)).toEqual({ status: 'valid' })`, `expect((await testKey(${str(p.id)}, ${str(good)}, refused)).status).toBe('invalid')`, `expect((await testKey(${str(p.id)}, ${str(good)}, down)).status).toBe('unverified')`)
        else code.push(`expect((await testKey(${str(p.id)}, ${str(good)}, ok)).status).toBe('unverified')`)
      }, '})')
      if (c.first_run) {
        const f = c.first_run
        code.blank()
        code.block("it('the first run saves the chosen provider and a key that works, and nothing when the person skips', async () => {", () => {
          code.push(
            'const lines: string[] = []',
            'const saved: Record<string, unknown>[] = []',
            `const answers = ['1', ${str(good)}]`,
            `const run = await runFirstRunFlow({ ask: async () => answers.shift() ?? '', log: (l) => lines.push(l), testKey: async () => ({ status: 'valid' }), save: async (patch) => void saved.push(patch) })`,
            "expect(run.outcome).toBe('saved')",
            `expect(saved).toEqual([{ ${str(f.backend_setting)}: ${str(p.id)}, ${str(f.key_setting)}: ${str(good)} }])`,
            `expect(lines.join('\\n')).toContain(${str(p.name)})`,
            "const skipped = await runFirstRunFlow({ ask: async () => '', log: () => undefined, save: async () => { throw new Error('nothing should be saved') } })",
            "expect(skipped.outcome).toBe('skipped')",
            "const wrong = ['1', 'bad', 'bad', 'bad']",
            "const gaveUp = await runFirstRunFlow({ ask: async () => wrong.shift() ?? '', log: () => undefined, save: async () => { throw new Error('nothing should be saved') } })",
            "expect(gaveUp.outcome).toBe('no_key')",
          )
        }, '})')
      }
    }
    if (c.consent) {
      code.blank()
      code.block("it('the terms are shown once per version, and a new version asks again', async () => {", () => {
        code.push(
          'let kept: string | undefined',
          'const store = { read: () => kept, write: (v: string) => void (kept = v) }',
          'let shown = 0',
          'const show = async () => void shown++',
          'expect(await gateConsent(store, false, show)).toBe(false)',
          'expect(shown).toBe(0)',
          'expect(await gateConsent(store, true, show)).toBe(true)',
          'expect(await gateConsent(store, true, show)).toBe(false)',
          'expect(shown).toBe(1)',
          'expect(kept).toBe(CONSENT_VERSION)',
          "kept = 'an older version'",
          'expect(await gateConsent(store, true, show)).toBe(true)',
        )
      }, '})')
    }
  }, '})')
  const names = [...(handled.length ? ['COMMAND_HANDLER_NAMES', 'runCommand'] : []), 'COMMANDS', 'SURFACES', 'commandProblems', 'commandsOf', 'dispatchKeys', 'helpLines', 'parseCommand', 'checkKey', 'testKey', 'runFirstRunFlow', 'CONSENT_VERSION', 'gateConsent']
  return assemble(header, code.toString(), [...names.map((n) => value('../src/commands.js', n)), value('vitest', 'describe'), value('vitest', 'expect'), value('vitest', 'it'), type('../src/commands.js', 'CommandHandlers')])
}

/** The files of a design's commands; none for a design without. */
export function commandFiles(d: AppDesign, header: string): SectionFile[] {
  if (!d.commands) return []
  return [
    { path: 'src/commands.ts', content: commandsFile(d, header) },
    { path: 'test/commands.test.ts', content: commandsTestFile(d, header) },
  ]
}
