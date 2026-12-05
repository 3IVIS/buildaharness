import { describe, expect, it } from 'vitest'
import { checkCommandTable, dispatchKey, commandsFor, dispatchKeysFor, matchCommand, type CommandRow } from './command-table'

type S = 'cli' | 'gui'
const rows: CommandRow<S>[] = [
  { name: '/help', usage: '/help', description: 'help', surfaces: 'cli-only', reason: 'no list' },
  { name: '/clear', usage: '/clear (/new)', description: 'clear', surfaces: 'cli-only', reason: 'button', aliases: ['/new'] },
  { name: '/memory', usage: '/memory', description: 'm', surfaces: 'cli-only', reason: 'panel' },
  { name: '/memory forget', usage: '/memory forget <n>', description: 'f', surfaces: 'cli-only', reason: 'panel' },
  { name: '/memory forget digest', usage: '/memory forget digest [id]', description: 'd', surfaces: 'cli-only', reason: 'panel' },
  { name: '/why', usage: '/why', description: 'w', surfaces: 'both' },
  { name: '/pane', usage: '/pane', description: 'p', surfaces: 'gui-only', reason: 'no terminal' },
]

describe('command table', () => {
  it('lists the rows a surface has, in order', () => {
    expect(commandsFor(rows, 'cli').map((r) => r.name)).toEqual(['/help', '/clear', '/memory', '/memory forget', '/memory forget digest', '/why'])
    expect(commandsFor(rows, 'gui').map((r) => r.name)).toEqual(['/why', '/pane'])
  })
  it('derives dispatch keys with aliases, once each', () => {
    expect(dispatchKeysFor(rows, 'cli')).toEqual(['/help', '/clear', '/new', '/memory', '/why'])
    expect(dispatchKeysFor(rows, 'gui')).toEqual(['/why', '/pane'])
  })
  it('keys on the first word', () => expect(dispatchKey('/memory forget digest')).toBe('/memory'))
  it('finds the longest matching name and returns the arguments', () => {
    expect(matchCommand(rows, '/memory forget digest 3')).toMatchObject({ row: { name: '/memory forget digest' }, args: '3' })
    expect(matchCommand(rows, '/memory forget 3')).toMatchObject({ row: { name: '/memory forget' }, args: '3' })
    expect(matchCommand(rows, '/memory  ')).toMatchObject({ row: { name: '/memory' }, args: '' })
    expect(matchCommand(rows, '/NEW now')).toMatchObject({ row: { name: '/clear' }, args: 'now' })
  })
  it('does not match an ordinary message, a partial word or a row of the other surface', () => {
    expect(matchCommand(rows, 'hello /why')).toBeUndefined()
    expect(matchCommand(rows, '/whyever')).toBeUndefined()
    expect(matchCommand(rows, '/help', 'gui')).toBeUndefined()
    expect(matchCommand(rows, '/pane', 'gui')?.row.name).toBe('/pane')
  })
  it('reports a repeated name, a colliding alias and a missing reason', () => {
    expect(checkCommandTable(rows)).toEqual([])
    const bad: CommandRow<S>[] = [
      { name: '/a', usage: '/a', description: '', surfaces: 'both' },
      { name: '/a', usage: '/a', description: '', surfaces: 'cli-only' },
      { name: '/b', usage: '/b', description: '', surfaces: 'both', aliases: ['/a'] },
    ]
    expect(checkCommandTable(bad)).toEqual(['repeated name: /a', 'no reason for /a', 'alias /a of /b is another command\'s key'])
  })
})
