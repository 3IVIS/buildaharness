// Drives the built page in headless Chromium (Playwright) and writes screenshots next to this file.
//   npm run build   (once)   then   node evidence.mjs
// Checks: a real case of each design runs in the tab with approvals, trace and spend; every case of both designs passes in the
// tab; documents survive a reload (IndexedDB); the API key is in memory only; the live path (real provider client, key from the
// page) sends the browser-access header, with the provider's endpoint answered by a route so no real call is made.
import { createServer } from 'node:http'
import { readFileSync, existsSync } from 'node:fs'
import { join, extname } from 'node:path'
import { chromium } from '@playwright/test'

const dir = join(import.meta.dirname, 'dist')
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }
const server = createServer((req, res) => {
  const p = join(dir, req.url === '/' ? 'index.html' : req.url.split('?')[0])
  if (!existsSync(p)) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': types[extname(p)] ?? 'application/octet-stream' }).end(readFileSync(p))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const url = `http://127.0.0.1:${server.address().port}/`

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1100, height: 900 } })
const external = []
page.on('request', (r) => !r.url().startsWith(url) && !r.url().startsWith('data:') && external.push(r.url()))
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))

const out = (name) => join(import.meta.dirname, name)
const ready = () => page.waitForSelector('body[data-ready=true]')
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`)
  if (!ok) process.exitCode = 1
}

// 1. doc-triage, case "10-move-approved": review, stage a move, approve it.
await page.goto(url)
await ready()
await page.selectOption('#case', '10-move-approved')
await page.click('[data-action=review]')
await page.waitForFunction(() => document.querySelectorAll('#trace li').length >= 3)
await page.click('[data-action=move]')
await page.waitForSelector('.card[data-decision]')
const card = await page.textContent('.card')
check(/Needs approval/.test(card) && /a\.txt/.test(card), 'a move is staged and shown for approval, naming a.txt')
await page.screenshot({ path: out('screenshot-1-approval-pending.png') })
const trace = await page.$$eval('#trace li', (l) => l.map((x) => x.textContent))
check(trace.length >= 6, `trace lists the steps (${trace.length} lines)`)
console.log(trace.map((t) => '  ' + t).join('\n'))
// The staged approval is kept through the FsBackend (IndexedDB): reload the tab and it is still waiting, then approve it.
await page.reload()
await ready()
await page.waitForSelector('.card[data-decision]')
check(/a\.txt/.test(await page.textContent('.card')), 'a pending approval survives a reload and is shown again')
await page.click('button[data-choice=approve]')
await page.waitForFunction(() => /^done|\bdone\b/.test(document.getElementById('trace').textContent) && document.getElementById('files').textContent.includes('needs-action'))
const files = await page.textContent('#files')
check(files.includes('needs-action/a.txt') && !files.includes('/docs/a.txt'), 'after approval a.txt moved to needs-action/ in the tab file system')
const spend = await page.textContent('#spend')
check(/\$0\.00[1-9]/.test(spend), `spend is shown and non-zero (${spend})`)
await page.screenshot({ path: out('screenshot-2-after-approval.png'), fullPage: true })

// 2. Reload: documents and kept records come back from IndexedDB; the pending-approval store is the same FsBackend.
await page.reload()
await ready()
check((await page.textContent('#files')).includes('needs-action/a.txt'), 'the file system survives a reload (IndexedDB)')

// 3. Every case of both designs, in the tab.
for (const id of ['doc-triage', 'note-check']) {
  await page.selectOption('#design', id)
  await page.click('#run-cases')
  await page.waitForFunction(() => document.body.dataset.casesTotal !== undefined && !document.getElementById('case-results').textContent.includes('running'))
  const [passed, total] = await page.evaluate(() => [Number(document.body.dataset.casesPassed), Number(document.body.dataset.casesTotal)])
  check(total > 0 && passed === total, `${id}: ${passed} of ${total} cases pass in the browser`)
  await page.evaluate(() => { delete document.body.dataset.casesTotal })
  if (id === 'doc-triage') await page.screenshot({ path: out('screenshot-3-cases.png'), fullPage: true })
}

// 4. Upload control: documents come from a file input.
await page.selectOption('#design', 'note-check')
await page.setInputFiles('#upload', [
  { name: 'ideas.md', mimeType: 'text/markdown', buffer: Buffer.from('# Ideas\nSomething worth keeping.') },
  { name: 'todo.md', mimeType: 'text/markdown', buffer: Buffer.from('Buy milk.') },
])
await page.waitForFunction(() => document.getElementById('files').textContent.includes('ideas.md'))
check((await page.textContent('#files')).includes('todo.md'), 'uploaded documents appear in the tab file system')

// 5. Live path with a key: the runtime's Anthropic client calls out from the tab. The provider endpoint is answered by a route.
let seen
await page.route('https://api.anthropic.com/**', async (route) => {
  const req = route.request()
  seen = { method: req.method(), headers: req.headers(), url: req.url() }
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
  const reply = JSON.stringify({ verdicts: [{ noteId: 'ideas.md', keep: true, importance: 'high', summary: 'An idea.' }, { noteId: 'todo.md', keep: false, importance: 'low', summary: 'Shopping.' }] })
  const sse = (o) => `data: ${JSON.stringify(o)}\n\n`
  return route.fulfill({
    status: 200,
    headers: { ...cors, 'content-type': 'text/event-stream' },
    body: sse({ type: 'message_start', message: { usage: { input_tokens: 900 } } }) + sse({ type: 'content_block_delta', delta: { text: reply } }) + sse({ type: 'message_delta', usage: { output_tokens: 120 } }) + 'data: [DONE]\n\n',
  })
})
await page.selectOption('#mode', 'live')
await page.selectOption('#provider', 'anthropic')
await page.fill('#key', 'sk-ant-test-key-1234567890')
await page.click('[data-action=check]')
await page.waitForFunction(() => document.getElementById('trace').textContent.includes('end'))
console.log('  result:', (await page.textContent('#result')).split('\n').slice(0, 4).join(' | '))
check(Boolean(seen) && seen.headers['x-api-key'] === 'sk-ant-test-key-1234567890', 'live: the provider is called from the tab with the key from the page')
check(seen?.headers['anthropic-dangerous-direct-browser-access'] === 'true', 'live: the browser-access header is sent')
const stored = await page.evaluate(async () => {
  const ls = JSON.stringify(Object.entries(localStorage))
  const db = await new Promise((res) => { const r = indexedDB.open('bah-browser-run'); r.onsuccess = () => res(r.result) })
  const all = await new Promise((res) => { const r = db.transaction('files').objectStore('files').getAll(); r.onsuccess = () => res(JSON.stringify(r.result)) })
  return ls + all
})
check(!stored.includes('sk-ant-test-key'), 'the key is in neither localStorage nor IndexedDB')
await page.screenshot({ path: out('screenshot-4-live-path.png'), fullPage: true })

check(external.every((u) => u.startsWith('https://api.anthropic.com/')), `no network request besides the intercepted provider endpoint (${external.length}: ${[...new Set(external)].join(', ') || 'none'})`)
check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)

await browser.close()
server.close()
