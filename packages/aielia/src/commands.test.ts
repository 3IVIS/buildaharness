import { unhandledCommandNote } from './commands.js'
import { describe, it, expect } from 'vitest'
import { COMMAND_REGISTRY, CLI_COMMANDS, CLI_ONLY_FEATURES, commandKey, dispatchKeysFor } from './commands.js'
import { EXPLAIN_COMMANDS } from './run-explain.js'
import { formatCommandHelp } from '@buildaharness/app-node'

describe('unhandledCommandNote', () => {
  it('says where a terminal command is in the apps', () => {
    expect(unhandledCommandNote('/memory')).toContain('Review what Aielia remembers')
    expect(unhandledCommandNote('/memory confirm 2')).toContain('Review what Aielia remembers')
    expect(unhandledCommandNote('/layers on semantic_hypotheses')).toContain('Settings')
    expect(unhandledCommandNote('/why now')).toContain('Nothing was sent')
    expect(unhandledCommandNote('/nope')).toContain('not a command')
  })

  it('leaves ordinary messages, paths and unknown names with words after them to the model', () => {
    for (const m of ['hello', 'what does /memory do?', '/etc/hosts looks odd', '/tmp is full']) expect(unhandledCommandNote(m)).toBeUndefined()
  })
})

describe('COMMAND_REGISTRY', () => {
  it('has a reason for every command that is not on both surfaces', () => {
    const missing = COMMAND_REGISTRY.filter((c) => c.surfaces !== 'both' && !c.reason?.trim()).map((c) => c.name)
    expect(missing).toEqual([])
  })

  it('has unique names and no alias that collides with another key', () => {
    const names = COMMAND_REGISTRY.map((c) => c.name)
    expect(new Set(names).size).toBe(names.length)
    const aliases = COMMAND_REGISTRY.flatMap((c) => c.aliases ?? [])
    const keys = new Set(COMMAND_REGISTRY.map((c) => commandKey(c.name)))
    expect(aliases.filter((a) => keys.has(a))).toEqual([])
  })

  it('projects /help from the registry entries that include the CLI', () => {
    expect(CLI_COMMANDS.map((c) => c.usage)).toEqual(COMMAND_REGISTRY.filter((c) => c.surfaces !== 'gui-only').map((c) => c.usage))
  })

  it('lists every documented CLI command (25 original + the merged /memory subcommands), and each appears in the help text', () => {
    expect(CLI_COMMANDS.map((c) => c.usage)).toEqual([
      '/help', '/exit (/quit, exit, quit)', '/clear (/new)', '/status', '/export [file]', '/undo', '/undo-action [id]', '/memory',
      '/memory export [file]', '/memory confirm <n|category>', '/memory reject <n|category>', '/memory forget <n> [erase]', '/memory forget digest [id]',
      '/memory history [events [fact]]', '/memory undo <seq>', '/memory status', '/memory archive [restore <n> | forget <n>]', '/memory consolidate [accept|dismiss <n>]', '/memory off | on', '/search <query>',
      '/model [name]', '/routines [list|run|approve|help …]', '/email <review|catchup|spam|todo|reply|file|rules|undo>', '/project [name]', '/cost', '/doctor', '/why', '/layers',
      '/sources', '/steps', '/plan', '/plan graph [thread-id]', '/plan sketch <request>', '/goals', '/config ...', '/layers settings', '/checkpoint [clear]',
    ])
    const help = formatCommandHelp(CLI_COMMANDS)
    for (const { usage } of CLI_COMMANDS) expect(help).toContain(usage)
  })

  it('lists the explain commands, /email, /project and /undo-action as the commands the apps handle', () => {
    expect(dispatchKeysFor('gui').sort()).toEqual([...EXPLAIN_COMMANDS, '/email', '/project', '/undo-action'].sort())
  })

  it('has no CLI-only feature left: /email is on both surfaces under the same name (decision 3)', () => {
    expect(CLI_ONLY_FEATURES).toEqual([])
    expect(COMMAND_REGISTRY.find((c) => c.name === '/email')).toMatchObject({ surfaces: 'both' })
  })

  it('keeps the apps-export reason for /memory export', () => {
    expect(COMMAND_REGISTRY.find((c) => c.name === '/memory export')).toMatchObject({ surfaces: 'cli-only', reason: 'apps export from the Memory panel' })
  })
})
