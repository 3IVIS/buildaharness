// A fake file backend that also has links: `links` maps a path to what it points at. Not a copy of any real file system:
// enough for realpath, stat, read and readDir to see through a link, and for a link to dangle.
import { fakeFs, type FakeFs } from '../testkit/fs'

export type LinkedFs = FakeFs & { links: Record<string, string>; reads: string[] }

export function linkedFs(opts: { rename?: boolean } = {}): LinkedFs {
  const base = fakeFs(opts)
  const links: Record<string, string> = {}
  const reads: string[] = []
  const through = (p: string): string => {
    for (const [l, t] of Object.entries(links)) if (p === l || p.startsWith(`${l}/`)) return through(t + p.slice(l.length))
    return p
  }
  const { readTextFile, readDir, stat } = base
  const fs = base as LinkedFs
  fs.links = links
  fs.reads = reads
  fs.readTextFile = (p) => { reads.push(p); return readTextFile(through(p)) }
  fs.stat = (p) => stat!(through(p))
  fs.readDir = async (d) => {
    const names = new Set(await readDir(through(d)))
    for (const l of Object.keys(links)) if (l.startsWith(`${d}/`) && !l.slice(d.length + 1).includes('/')) names.add(l.slice(d.length + 1))
    return [...names]
  }
  fs.realpath = async (p) => {
    const r = through(p)
    if (r !== '/' && !(await stat!(r))) throw Object.assign(new Error(`ENOENT ${p}`), { code: 'ENOENT' })
    return r
  }
  return fs
}
