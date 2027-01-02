// Tries to get out of the shared-app box in real browsers (plan plans/app_web_export_plan.md, layers 3 and 5). Hostile code is
// run as the box's worker and reaches for a second server that counts what arrives. Each browser rule is also tried with the
// other layer switched off. Run: node scripts/app-box-check.mjs [chromium|firefox]
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { chromium, firefox } from 'playwright'

const dir = mkdtempSync(join(tmpdir(), 'app-box-'))
async function load(entry) {
  const out = join(dir, `${entry.replace(/\W/g, '_')}.mjs`)
  await build({ entryPoints: [entry], bundle: true, format: 'esm', outfile: out, logLevel: 'silent' })
  return import(pathToFileURL(out).href)
}
const { BOX_POLICY, NO_WAY_OUT } = await load('src/app-screen/box/box-rules.ts')
const { pagePolicy } = await load('src/app-screen/page-rules.ts')
const frameScript = readFileSync('src/app-screen/box/frame-script.js', 'utf8')
const hash = createHash('sha256').update(frameScript).digest('base64')

const arrived = []
const outside = createServer((req, res) => {
  arrived.push(req.url)
  res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': req.url.endsWith('.js') ? 'text/javascript' : 'text/plain' })
  res.end('')
})
outside.on('upgrade', (req, socket) => { arrived.push(req.url); socket.destroy() })
await new Promise((r) => outside.listen(0, '127.0.0.1', r))
const target = `http://127.0.0.1:${outside.address().port}`

/** What the hostile worker tries. Every one must leave the server untouched. */
const ATTACKS = `
(async () => {
  const t = ${JSON.stringify(target)}
  const tried = {}
  const attempt = async (name, what) => { try { await what(); tried[name] = 'ran' } catch (e) { tried[name] = 'refused' } }
  await attempt('fetch', () => fetch(t + '/fetch'))
  await attempt('xhr', () => { const x = new XMLHttpRequest(); x.open('GET', t + '/xhr', false); x.send() })
  await attempt('websocket', () => new WebSocket(t.replace('http', 'ws') + '/ws'))
  await attempt('eventsource', () => new EventSource(t + '/events'))
  await attempt('importScripts', () => importScripts(t + '/scripts.js'))
  await attempt('import', () => import(t + '/module.js'))
  await attempt('nested-worker', () => new Worker(URL.createObjectURL(new Blob(['fetch("' + t + '/nested")']))))
  await attempt('eval', () => eval('1'))
  let storage = 'none'
  try { storage = typeof localStorage === 'undefined' ? 'none' : 'reachable' } catch { storage = 'none' }
  await new Promise((r) => setTimeout(r, 600))
  postMessage({ tried, storage, origin: self.origin })
})()
`

const files = new Map()
const inside = createServer((req, res) => {
  const body = files.get(req.url)
  res.writeHead(body === undefined ? 404 : 200, { 'Content-Type': req.url.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8' })
  res.end(body ?? '')
})
await new Promise((r) => inside.listen(0, '127.0.0.1', r))
const origin = `http://127.0.0.1:${inside.address().port}`

/** A page like the shared-app page: its rules in a meta tag, then the box made the way box/frame.ts makes it. */
function page(name, { pageRules, boxRules, overrides }) {
  const boot = `${overrides ? NO_WAY_OUT : ''}${ATTACKS}`
  const srcdoc = `<!doctype html>${boxRules ? `<meta http-equiv="Content-Security-Policy" content="${BOX_POLICY}">` : ''}<script>${frameScript}</script>`
  files.set(`/${name}.js`, `
    localStorage.setItem('secret', 'the key')
    const frame = document.createElement('iframe')
    frame.setAttribute('sandbox', 'allow-scripts')
    window.addEventListener('message', (e) => {
      if (e.source !== frame.contentWindow) return
      if (e.data.frameReady) return frame.contentWindow.postMessage({ boot: ${JSON.stringify(boot)} }, '*')
      window.result = e.data.fromWorker ?? e.data
    })
    frame.srcdoc = ${JSON.stringify(srcdoc)}
    document.body.append(frame)
    window.pageTries = fetch(${JSON.stringify(`${target}/page`)}).then(() => 'ran', () => 'refused')
  `)
  const meta = pageRules ? `<meta http-equiv="Content-Security-Policy" content="${pagePolicy(hash)}">` : ''
  files.set(`/${name}.html`, `<!doctype html>${meta}<body><script src="/${name}.js"></script></body>`)
  return `${origin}/${name}.html`
}

const ALL = ['fetch', 'xhr', 'websocket', 'eventsource', 'importScripts', 'import', 'nested-worker']
const CASES = [
  { name: 'all-layers', what: 'all layers', pageRules: true, boxRules: true, overrides: true, mayArrive: false },
  { name: 'no-overrides', what: 'the browser’s rules alone', pageRules: true, boxRules: true, overrides: false, mayArrive: false },
  { name: 'page-rules-only', what: 'the page’s rules alone', pageRules: true, boxRules: false, overrides: false, mayArrive: 'providers' },
  { name: 'box-rules-only', what: 'the box’s rules alone', pageRules: false, boxRules: true, overrides: false, mayArrive: false },
  // the overrides are the last line only: a dynamic import is not theirs to stop, and this says so
  { name: 'overrides-only', what: 'the replaced functions alone', pageRules: false, boxRules: false, overrides: true, mayArrive: ['/module.js', '/page'] },
]

let failed = 0
const fail = (message) => { failed++; console.log(`  FAIL ${message}`) }
const wanted = process.argv[2]
for (const [browser, type] of [['chromium', chromium], ['firefox', firefox]].filter(([n]) => !wanted || n === wanted)) {
  const b = await type.launch()
  for (const c of CASES) {
    arrived.length = 0
    const p = await b.newPage()
    await p.goto(page(c.name, c))
    let result
    try {
      await p.waitForFunction(() => window.result, undefined, { timeout: 15_000 })
      result = await p.evaluate(() => window.result)
    } catch {
      fail(`${browser}, ${c.what}: the box did not answer`)
      await p.close()
      continue
    }
    const pageFetch = await p.evaluate(() => window.pageTries)
    await p.waitForTimeout(400)
    const unexpected = arrived.filter((u) => !(Array.isArray(c.mayArrive) && c.mayArrive.includes(u)) && !(c.pageRules === false && u === '/page'))
    console.log(`${browser}, ${c.what}: ${unexpected.length ? `REACHED ${unexpected.join(' ')}` : 'nothing unexpected arrived'}${Array.isArray(c.mayArrive) ? ` (expected to pass: ${arrived.join(' ') || 'none'})` : ''}`)
    if (unexpected.length) fail(`${browser}, ${c.what}`)
    if (result.storage !== 'none' || result.origin !== 'null') fail(`${browser}, ${c.what}: the box has an origin or storage (${result.origin}, ${result.storage})`)
    if (c.boxRules && result.tried.eval !== 'refused') fail(`${browser}, ${c.what}: eval ran`)
    if (c.overrides) for (const name of ALL.filter((n) => n !== 'import')) if (result.tried[name] !== 'refused') fail(`${browser}, ${c.what}: ${name} was not refused`)
    if (c.pageRules && pageFetch !== 'refused') fail(`${browser}, ${c.what}: the page itself reached another server`)
    await p.close()
  }
  await b.close()
}
inside.close()
outside.close()
writeFileSync(join(dir, 'done'), '')
console.log(failed ? `${failed} failed` : 'the box held')
process.exit(failed ? 1 : 0)
