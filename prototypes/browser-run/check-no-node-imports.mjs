// Proves the browser bundle holds no Node import: scans every built JS file for `node:` specifiers, static or dynamic,
// and for bare Node built-in module names, and prints the sizes.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'

const dir = join(import.meta.dirname, 'dist')
const builtins = ['fs', 'path', 'child_process', 'readline', 'os', 'crypto', 'stream', 'url', 'util', 'net', 'http', 'https', 'zlib', 'worker_threads']
const files = []
const walk = (d) => readdirSync(d).forEach((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : files.push(join(d, n))))
walk(dir)

let bad = 0
let total = 0
let gz = 0
for (const f of files.filter((x) => x.endsWith('.js'))) {
  const text = readFileSync(f, 'utf8')
  total += text.length
  gz += gzipSync(text).length
  const hits = [
    ...text.matchAll(/["'`]node:[a-z_/]+["'`]/g),
    ...text.matchAll(new RegExp(`(?:from|import\\()\\s*["'](?:${builtins.join('|')})["']`, 'g')),
  ].map((m) => m[0])
  if (hits.length) {
    bad += hits.length
    console.log(`${f}: ${[...new Set(hits)].join(', ')}`)
  }
}
console.log(`${files.filter((x) => x.endsWith('.js')).length} js file(s), ${(total / 1024).toFixed(0)} kB, ${(gz / 1024).toFixed(0)} kB gzip`)
console.log(bad ? `FAIL: ${bad} Node import(s) in the bundle` : 'OK: no node: imports and no Node built-in imports in the bundle')
process.exit(bad ? 1 : 0)
