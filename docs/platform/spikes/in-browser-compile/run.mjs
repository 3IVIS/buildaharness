import { createServer } from 'node:http'
import { existsSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { createRequire } from 'node:module'
const require = createRequire('/home/developer/Documents/Projects/buildaharness/.claude/worktrees/integration/package.json')
const { chromium } = require('@playwright/test')
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm' }
const server = createServer((req, res) => { const p = join('public', req.url === '/' ? 'index.html' : req.url.split('?')[0]); if (!existsSync(p)) return res.writeHead(404).end(); res.writeHead(200, { 'content-type': types[extname(p)] ?? 'application/octet-stream' }).end(readFileSync(p)) })
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const browser = await chromium.launch()
const page = await browser.newPage()
page.on('pageerror', (e) => console.log('pageerror', String(e).slice(0, 300)))
page.on('console', (m) => m.type() === 'error' && console.log('console', m.text().slice(0, 300)))
await page.goto('http://127.0.0.1:' + server.address().port + '/')
await page.waitForFunction(() => window.__done, null, { timeout: 120000 })
console.log(JSON.stringify(await page.evaluate(() => window.__done), null, 1))
await browser.close(); server.close()
