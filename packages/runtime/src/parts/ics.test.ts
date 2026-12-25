import { describe, expect, it } from 'vitest'
import { writeCalendar } from './ics'

describe('writeCalendar', () => {
  const at = '2026-12-23T10:11:12.000Z'

  it('writes all-day events with escaped text and short lines', () => {
    const out = writeCalendar([{ id: 'a', date: '2027-02-28', title: `Keys, then; ${'é'.repeat(60)}`, note: 'one\ntwo' }, { id: 'b', date: 'soon', title: 'No date' }], { product: 'Test', at })
    expect(out).toContain('DTSTAMP:20261223T101112Z\r\nDTSTART;VALUE=DATE:20270228\r\nDTEND;VALUE=DATE:20270301\r\n')
    expect(out).toContain('SUMMARY:Keys\\, then\\; ')
    expect(out).toContain('DESCRIPTION:one\\ntwo')
    expect(out).not.toContain('No date')
    for (const line of out.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
    expect(out.replace(/\r\n /g, '')).toContain(`Keys\\, then\\; ${'é'.repeat(60)}`)
  })
})
