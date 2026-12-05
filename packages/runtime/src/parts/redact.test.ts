import { describe, it, expect } from 'vitest'
import { createRedactor, redactUrlCredentials } from './redact'

describe('redactUrlCredentials', () => {
  it('masks credentials and query values, leaves the rest', () => {
    const table = ['http://u:pw@localhost:8787', 'https://h/p?key=abc&x=1', 'https://h/p?key=a%20b', 'http://localhost:8787', 'not a url', 'sk-ant-abc123', '', 'https://:tok@h/', 'ftp://user@h/x#frag', 'https://h/?a=***']
    expect(table.map(redactUrlCredentials)).toEqual(['http://***:***@localhost:8787/', 'https://h/p?key=***&x=***', 'https://h/p?key=***', 'http://localhost:8787', 'not a url', 'sk-ant-abc123', '', 'https://:***@h/', 'ftp://***@h/x#frag', 'https://h/?a=***'])
  })
})

describe('createRedactor', () => {
  const r = createRedactor([
    { name: 'anthropic-key', pattern: /sk-ant-[A-Za-z0-9_-]+/ },
    { name: 'bearer', pattern: /Bearer (?<secret>[A-Za-z0-9._-]+)/, replacement: '[hidden]' },
  ])
  it('masks urls and patterns inside a line', () => {
    expect(r.line('call https://u:p@h/x?k=1 with sk-ant-abc123 and Bearer tok.en done')).toBe('call https://***:***@h/x?k=*** with *** and Bearer [hidden] done')
  })
  it('leaves clean lines unchanged and reports matches', () => {
    expect(r.line('nothing here')).toBe('nothing here')
    expect(r.matched('x sk-ant-1 y')).toEqual(['anthropic-key'])
    expect(r.matched('x sk-ant-1 y')).toEqual(['anthropic-key'])
  })
})
