import { describe, expect, it } from 'vitest'
import { exactMatch } from './mail-rules'
import { domainOf } from './privacy'


describe('the domain of an address', () => {
  it('is what follows the last @, the same everywhere, and nothing when there is none', () => {
    expect(domainOf(' "a@b"@Shop.Example ')).toBe('shop.example')
    expect(domainOf('unknown')).toBe('')
    expect(exactMatch({ kind: 'domain', domain: 'unknown' }, { from: { address: 'unknown' } } as never)).toBe(false)
  })
})
