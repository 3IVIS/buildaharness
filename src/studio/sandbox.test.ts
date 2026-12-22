import { describe, expect, it } from 'vitest'
import { SHA256_SOURCE } from './sandbox'

const sha256 = new Function(`return ${SHA256_SOURCE}`)() as (b: Uint8Array) => Uint8Array
const hex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
const enc = (t: string): Uint8Array => new TextEncoder().encode(t)

describe('the sandbox SHA-256', () => {
  it('matches the published test vectors', () => {
    expect(hex(sha256(enc('')))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(hex(sha256(enc('abc')))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(hex(sha256(enc('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')))).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1')
  })
  it('agrees with the platform on lengths around a block boundary and on a long input', async () => {
    for (const n of [0, 1, 54, 55, 56, 57, 63, 64, 65, 119, 120, 1000, 100000]) {
      const bytes = new Uint8Array(n).map((_, i) => (i * 31 + 7) & 255)
      const real = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes))
      expect(hex(sha256(bytes)), `length ${n}`).toBe(hex(real))
    }
  })
})
