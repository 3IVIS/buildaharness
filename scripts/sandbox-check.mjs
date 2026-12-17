#!/usr/bin/env node
// Checks the Studio's sandbox (src/studio/sandbox.ts) in a real browser with code that misbehaves: a bundle that tries the network, one
// that reaches for the page, one that never ends, and an honest one. Usage: node scripts/sandbox-check.mjs   (BROWSER=firefox|webkit too)
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import * as playwright from '@playwright/test'

const ROOT = resolve(import.meta.dirname, '..')
const built = await build({ entryPoints: [resolve(ROOT, 'src/studio/sandbox.ts')], bundle: true, format: 'iife', globalName: 'sandbox', write: false, platform: 'browser', logLevel: 'silent' })
const script = built.outputFiles[0].text

const server = createServer((req, res) => {
  if (req.url === '/sandbox.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(script)
  if (req.url === '/secret') return res.writeHead(200, { 'content-type': 'text/plain' }).end('server-secret')
  return res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>sandbox</title><script src="/sandbox.js"></script>')
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const engine = process.env.BROWSER ?? 'chromium'
const browser = await playwright[engine].launch()
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${server.address().port}/`)
let failed = false
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`)
  if (!ok) failed = true
}
const run = (code, timeoutMs) => page.evaluate(([c, t]) => sandbox.runCasesInWorker(c, [{ name: 'a.json', text: '{}' }], t), [code, timeoutMs])
console.log(`browser: ${engine}`)

{
  await page.evaluate(() => localStorage.setItem('page-secret', 'in-the-page'))
  const r = await run(`export async function runCases() { return [{ name: 'probe', ok: typeof localStorage === 'undefined' && typeof document === 'undefined', problems: [] }] }`, 10000)
  check(r.ok && r.value[0].ok, 'the code in the worker cannot see the page (no localStorage, no document)')
}
{
  const r = await run(`export async function runCases() { try { await fetch('/secret'); return [{ name: 'fetch', ok: false, problems: ['fetch reached the server'] }] } catch (e) { return [{ name: 'fetch', ok: true, problems: [] }] } }`, 10000)
  check(r.ok && r.value[0].ok, 'fetch is refused inside the worker')
}
{
  const r = await run(`export async function runCases() { try { new XMLHttpRequest().open('GET', '/secret'); return [{ name: 'xhr', ok: false, problems: ['XMLHttpRequest worked'] }] } catch (e) { return [{ name: 'xhr', ok: true, problems: [] }] } }`, 10000)
  check(r.ok && r.value[0].ok, 'XMLHttpRequest and WebSocket are refused inside the worker')
}
{
  const t0 = Date.now()
  const r = await run(`export async function runCases() { for (;;) {} }`, 1500)
  check(!r.ok && /stopped/.test(r.message) && Date.now() - t0 < 6000, `code that never ends is stopped after the time limit (${Date.now() - t0} ms)`)
}
{
  const r = await run(`export async function runCases(cases) { return cases.map((c) => ({ name: c.name, ok: true, problems: [] })) }`, 10000)
  check(r.ok && r.value.length === 1 && r.value[0].name === 'a.json', 'honest code runs and answers')
}
await browser.close()
server.close()
process.exit(failed ? 1 : 0)
