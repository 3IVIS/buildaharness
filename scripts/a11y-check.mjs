#!/usr/bin/env node
// Runs an automated accessibility check (axe-core) over the built Studio: each route in Chromium, with every disclosure opened.
//   VITE_STUDIO_ONLY=1 npx vite build --outDir /tmp/studio-dist && node scripts/a11y-check.mjs /tmp/studio-dist
// axe-core is not a dependency of this repository: the first run installs it into a scratch folder under the system temp directory
// (npm, one package), so nothing changes in package.json. Exit code 1 when any route has a violation. It finds what a machine can find;
// it does not replace trying the Studio with a keyboard and a screen reader.
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import * as playwright from '@playwright/test'

const AXE_VERSION = '4.10.2'
const dir = resolve(process.argv[2] ?? 'dist')
const ROUTES = ['start', 'design', 'build', 'compare', 'import', 'audit', 'canvas', 'apps', 'key', 'run/doc-triage']

const scratch = join(tmpdir(), `bah-axe-${AXE_VERSION}`)
const axePath = join(scratch, 'node_modules', 'axe-core', 'axe.min.js')
if (!existsSync(axePath)) {
  mkdirSync(scratch, { recursive: true })
  execFileSync('npm', ['install', '--silent', '--no-audit', '--no-fund', '--prefix', scratch, `axe-core@${AXE_VERSION}`], { stdio: 'inherit' })
}
const axe = readFileSync(axePath, 'utf8')

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.wasm': 'application/wasm' }
const server = createServer((req, res) => {
  const p = join(dir, req.url === '/' ? 'index.html' : decodeURIComponent((req.url ?? '').split('?')[0]))
  if (!existsSync(p)) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': types[extname(p)] ?? 'application/octet-stream' }).end(readFileSync(p))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const url = `http://127.0.0.1:${server.address().port}/`
const browser = await playwright.chromium.launch()
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
let failed = 0
for (const route of ROUTES) {
  await page.goto(`${url}#${route}`)
  await page.waitForTimeout(1200)
  await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true }))
  await page.evaluate(axe)
  const found = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations.map((v) => ({ id: v.id, impact: v.impact, count: v.nodes.length, first: v.nodes[0].target.join(' ').slice(0, 100) })))
  if (found.length === 0) console.log(`PASS #${route}: no violations`)
  else { failed++; for (const v of found) console.log(`FAIL #${route}: ${v.id} (${v.impact}) x${v.count}, first at ${v.first}`) }
}
await browser.close()
server.close()
process.exit(failed > 0 ? 1 : 0)
