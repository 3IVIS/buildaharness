import { describe, expect, it } from 'vitest'
import { createSourcesReadRecord } from './sources-read-record'

describe('createSourcesReadRecord', () => {
  it('keeps what a session read, oldest first, without repeating the newest entry', () => {
    const record = createSourcesReadRecord()
    record.note('s', [{ tool: 'read_file', path: 'a' }, { tool: 'read_file', path: 'a' }, { tool: 'fetch_url', path: 'u' }])
    record.note('s', [{ tool: 'fetch_url', path: 'u' }])
    expect(record.get('s')).toEqual(['read_file: a', 'fetch_url: u'])
    expect(record.get('other')).toEqual([])
  })
  it('ignores nothing read, keeps only the newest entries and forgets a session on clear', () => {
    const record = createSourcesReadRecord(3)
    record.note('s', undefined)
    record.note('s', [])
    expect(record.get('s')).toEqual([])
    record.note('s', ['1', '2', '3', '4'].map((path) => ({ tool: 't', path })))
    expect(record.get('s')).toEqual(['t: 2', 't: 3', 't: 4'])
    record.clear('s')
    expect(record.get('s')).toEqual([])
  })
})
