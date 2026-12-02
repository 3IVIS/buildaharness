// Run by `npm pack`/`npm publish` (prepack): stops when dist is missing, or has no shebang on the cli (bundle.mjs itself checks what dist imports).
import { builtinModules } from 'node:module'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist')
const need = ['index.js', 'index.d.ts', 'cli.js']
const missing = need.filter((f) => !existsSync(join(dist, f)))
if (missing.length) { console.error(`dist is missing ${missing.join(', ')}: run npm run build`); process.exit(1) }
if (!readFileSync(join(dist, 'cli.js'), 'utf8').startsWith('#!')) { console.error('dist/cli.js lost its shebang'); process.exit(1) }

// No declaration may import (or augment) a package that is not a declared dependency: a consumer's typecheck could not resolve it.
const pkg = JSON.parse(readFileSync(join(dist, '..', 'package.json'), 'utf8'))
const declared = new Set([...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.peerDependencies ?? {}), ...Object.keys(pkg.optionalDependencies ?? {})])
const stray = []
const walk = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) walk(p)
    else if (e.name.endsWith('.d.ts')) {
      const text = readFileSync(p, 'utf8')
      for (const m of text.matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+|\bdeclare\s+module\s+|\brequire\s*\(\s*)['"]([^'"]+)['"]/g)) {
        const spec = m[1]
        if (spec.startsWith('.') || spec.startsWith('/')) continue
        const name = spec.startsWith('node:') ? 'node' : spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/')
        if (name !== 'node' && !declared.has(name) && !builtinModules.includes(name)) stray.push(`${p.slice(dist.length + 1)} -> ${spec}`)
      }
    }
  }
}
walk(dist)
if (stray.length) { console.error(`dist declarations use packages that are not dependencies:\n  ${stray.join('\n  ')}`); process.exit(1) }
