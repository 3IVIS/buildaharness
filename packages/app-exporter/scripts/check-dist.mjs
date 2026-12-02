// Run by `npm pack`/`npm publish` (prepack): stops when dist is missing, or has no shebang on the cli (bundle.mjs itself checks what dist imports).
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist')
const need = ['index.js', 'index.d.ts', 'cli.js']
const missing = need.filter((f) => !existsSync(join(dist, f)))
if (missing.length) { console.error(`dist is missing ${missing.join(', ')}: run npm run build`); process.exit(1) }
if (!readFileSync(join(dist, 'cli.js'), 'utf8').startsWith('#!')) { console.error('dist/cli.js lost its shebang'); process.exit(1) }
