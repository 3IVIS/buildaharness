// @vitest-environment node
// A .bah comes from anywhere, so it is hostile until read: every case below must come back as issues, never as an exception, a hang,
// a file outside the project or an allocation of the size the attacker chose.
import { zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { DEFAULT_LIMITS, packProject, readProject, unpackProject } from '../src/index.js'
import { catalogue, smallProject, zipOf } from './support.js'

const refused = (bytes: Uint8Array, limits = {}) => {
  const r = unpackProject(bytes, limits)
  expect(r.ok).toBe(false)
  return r.ok ? [] : r.issues
}
const u8 = (n: number, fill = 0) => new Uint8Array(n).fill(fill)

describe('hostile archives', () => {
  it('a good archive opens (control)', () => {
    const packed = packProject(smallProject(), { catalogue })
    expect(packed.ok).toBe(true)
    if (packed.ok) expect(unpackProject(packed.bytes).ok).toBe(true)
  })

  it('refuses a path that leaves the project, an absolute path, a backslash and a name that is not plain', () => {
    for (const name of ['../evil.txt', 'assets/../../evil.txt', '/etc/passwd', 'assets\\..\\evil.txt', 'C:/x.txt', 'assets/./x.txt', 'assets//x', '__proto__', 'assets/__proto__', 'assets/' + 'a/'.repeat(20) + 'x', 'assets/' + 'n'.repeat(500)]) {
      const issues = refused(zipOf({ 'project.json': '{}', [name]: 'x' }))
      expect(issues.length, name).toBeGreaterThan(0)
    }
  })

  it('refuses a name that is not a place a project has', () => {
    for (const name of ['evil.sh', 'src/index.ts', '.git/config', 'design/x.json', 'node_modules/a.js']) expect(refused(zipOf({ [name]: 'x' })).length).toBe(1)
    expect(refused(zipOf({ 'evil.sh': 'x' }))[0]!.message).toContain('not a place')
  })

  it('never opens an archive inside an archive', () => {
    const inner = packProject(smallProject(), { catalogue })
    expect(inner.ok).toBe(true)
    if (!inner.ok) return
    const issues = refused(zipOf({ 'project.json': '{}', 'assets/inner.bah': inner.bytes }))
    expect(issues[0]!.message).toContain('inside a project')
    // an archive under another name is just an asset: bytes, never unpacked
    const files = smallProject()
    files['assets/inner.dat'] = inner.bytes
    const r = packProject(files, { catalogue })
    expect(r.ok).toBe(true)
    if (r.ok) {
      const back = unpackProject(r.bytes)
      expect(back.ok && Object.keys(back.files).filter((p) => p.startsWith('assets/')).sort()).toEqual(['assets/inner.dat', 'assets/pic.bin', 'assets/sample.txt'])
    }
  })

  it('stops a zip bomb at the limit, counting the bytes that come out, and does not build the whole file', () => {
    const bomb = zipSync({ 'assets/zeros.bin': u8(60 * 1024 * 1024) })
    expect(bomb.length).toBeLessThan(200_000)
    const t0 = Date.now()
    const issues = refused(bomb, { maxFileBytes: 1024 * 1024 })
    expect(issues[0]!.message).toContain('the most for one file')
    expect(Date.now() - t0).toBeLessThan(5000)
    // many files that are each fine but together too much
    const many: Record<string, Uint8Array> = {}
    for (let i = 0; i < 40; i++) many[`assets/z${i}.bin`] = u8(1024 * 1024)
    expect(refused(zipSync(many), { maxTotalBytes: 8 * 1024 * 1024 })[0]!.message).toContain('larger than')
    // with the real defaults a 200 MB bomb is stopped too
    expect(refused(zipSync({ 'assets/zeros.bin': u8(200 * 1024 * 1024) }))[0]!.message).toContain(`${DEFAULT_LIMITS.maxFileBytes}`)
  })

  it('does not believe a header that lies about its size', () => {
    const real = zipSync({ 'assets/zeros.bin': u8(20 * 1024 * 1024) })
    const lie = real.slice()
    const view = new DataView(lie.buffer)
    // the local header: uncompressed size at 22; the central directory repeats it
    view.setUint32(22, 10, true)
    for (let i = 0; i < lie.length - 4; i++) if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, 10, true)
    const t0 = Date.now()
    const r = unpackProject(lie, { maxFileBytes: 1024 * 1024 })
    expect(r.ok).toBe(false)
    expect(Date.now() - t0).toBeLessThan(5000)
  })

  it('refuses too many files, an archive that is too big, and a name given twice', () => {
    const many: Record<string, Uint8Array> = {}
    for (let i = 0; i < 300; i++) many[`assets/f${i}.txt`] = u8(1, 97)
    expect(refused(zipSync(many), { maxFiles: 100 })[0]!.message).toContain('more than 100 files')
    expect(refused(u8(5000, 1), { maxArchiveBytes: 1000 })[0]!.message).toContain('the most that is opened')
    expect(refused(zipOf({ 'assets/A.txt': 'a', 'assets/a.txt': 'b' }))[0]!.message).toContain('twice')
  })

  it('refuses what is not an archive, a truncated archive, and an unknown kind of compression', () => {
    refused(new TextEncoder().encode('this is not a zip file at all, just text, long enough to pass the size check'))
    refused(u8(10))
    const good = zipOf({ 'project.json': '{}', 'assets/a.txt': 'hello hello hello hello' })
    refused(good.slice(0, Math.floor(good.length / 2)))
    const odd = good.slice()
    new DataView(odd.buffer).setUint16(8, 99, true) // the first entry's compression method
    refused(odd)
  })

  it('a hostile project.json does not crash the reader: deeply nested, huge, not an object', () => {
    for (const body of ['['.repeat(200_000), '{"a":'.repeat(50_000), 'x'.repeat(DEFAULT_LIMITS.maxJsonBytes + 10), '[]', 'null', '"text"']) {
      const files = smallProject()
      files['project.json'] = body
      const r = readProject(files, { catalogue })
      expect(r.ok).toBe(false)
    }
    // the same in the design
    const files = smallProject()
    files['design/note-check.app.json'] = '['.repeat(200_000)
    const r = readProject(files, { catalogue })
    expect(!r.ok && r.issues[0]!.path).toBe('design/note-check.app.json')
  })

  it('files that are too many or too big are refused before any of them is parsed', () => {
    const big = smallProject()
    big['assets/big.bin'] = u8(2048)
    const r = readProject(big, { catalogue, limits: { maxFileBytes: 1024 } })
    expect(!r.ok && r.issues.some((i) => i.path === 'assets/big.bin')).toBe(true)
    const many = smallProject()
    for (let i = 0; i < 30; i++) many[`assets/f${i}.txt`] = 'x'
    expect(readProject(many, { catalogue, limits: { maxFiles: 20 } }).ok).toBe(false)
  })
})
