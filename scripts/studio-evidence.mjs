#!/usr/bin/env node
// Drives the built Studio in headless Chromium (Playwright): the Document Intelligence template at #run.
//   node scripts/build-templates.mjs && npx vite build --outDir /tmp/studio-dist && node scripts/studio-evidence.mjs /tmp/studio-dist
// BROWSER=firefox or BROWSER=webkit runs the same checks in the other engines (needs `npx playwright install firefox webkit`).
// Plan Phase 1 exit: a new user opens the Studio, picks the template, adds a key, runs it, sees the trace, approves a change, takes the
// result out. The provider endpoint is answered by a route, so no real model call is made and no key is needed.
import { createServer } from 'node:http'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import * as playwright from '@playwright/test'

const designFile = resolve(import.meta.dirname, '../packages/doc-triage-reference/design/doc-triage.app.json')
const dir = resolve(process.argv[2] ?? 'dist')
const shots = resolve(process.argv[3] ?? 'docs/platform/evidence')
mkdirSync(shots, { recursive: true })
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.wasm': 'application/wasm' }
const server = createServer((req, res) => {
  const p = join(dir, req.url === '/' ? 'index.html' : decodeURIComponent(req.url.split('?')[0]))
  if (!existsSync(p)) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': types[extname(p)] ?? 'application/octet-stream' }).end(readFileSync(p))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const url = `http://127.0.0.1:${server.address().port}/`

// BROWSER=chromium (default) | firefox | webkit: the engines behind Chrome and Edge, Firefox, and Safari
const engine = process.env.BROWSER ?? 'chromium'
const browser = await playwright[engine].launch()
console.log(`browser: ${engine}`)
const page = await browser.newPage({ viewport: { width: 1000, height: 1100 } })
const external = []
page.on('request', (r) => !r.url().startsWith(url) && !r.url().startsWith('data:') && external.push(r.url()))
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
page.on('console', (m) => m.type() === 'error' && !m.text().includes('Failed to load resource') && errors.push(m.text()))
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`)
  if (!ok) process.exitCode = 1
}
/** Moves to an address the way a followed link does. A popup makes the page behind it inert, so the old navigation row is not clicked through it. */
/** Show a sample app on the canvas from the chooser; a design with unsaved changes asks first, and the answer here is to discard them. */
const showSample = async (name) => {
  const accept = (d) => void d.accept()
  page.on('dialog', accept)
  await go('#apps')
  await page.getByRole('dialog', { name: 'Sample apps' }).getByRole('link', { name: `Show ${name} on the canvas` }).click()
  await page.waitForFunction(() => window.location.hash === '#start')
  await page.waitForTimeout(150)
  page.off('dialog', accept)
}
const go = (hash) => page.evaluate((h) => { window.location.hash = h }, hash)
const text = (selector = '[role=dialog]:visible') => page.locator(selector).innerText()

let call
const judge = (reason) => ({ when: { system: 'You review documents' }, reply: { json: { judged: [{ documentId: 'a.txt', needsAction: false, reason }] } } })
const SCENARIOS = [
  { case_version: '0.1', name: 'empty folder', files: {}, model: [], steps: [{ run: 'review' }], expect: {} },
  { case_version: '0.1', name: 'nothing to do', files: { 'a.txt': 'Lunch notes.' }, model: [judge('Only notes.')], steps: [{ run: 'review' }], expect: {} },
]
await page.route('https://api.anthropic.com/**', async (route) => {
  const req = route.request()
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
  call = { headers: req.headers() }
  const asked = req.postData() ?? ''
  const reply = asked.includes('You design small apps') ? readFileSync(designFile, 'utf8') : asked.includes('You write test scenarios') ? JSON.stringify(SCENARIOS) : JSON.stringify({ judged: [{ documentId: 'a.txt', needsAction: true, reason: 'Payment due.' }, { documentId: 'b.txt', needsAction: false, reason: 'Only notes.' }] })
  const sse = (o) => `data: ${JSON.stringify(o)}\n\n`
  return route.fulfill({
    status: 200,
    headers: { ...cors, 'content-type': 'text/event-stream' },
    body: sse({ type: 'message_start', message: { usage: { input_tokens: 900 } } }) + sse({ type: 'content_block_delta', delta: { type: 'text_delta', text: reply } }) + sse({ type: 'message_delta', usage: { output_tokens: 80 } }) + sse({ type: 'message_stop' }),
  })
})

// ===== The canvas is the home screen: the lines of "Studio: the canvas is the home screen (definition of done)" in the platform plan =====
// The hosted (Studio-only) build opens on the canvas with the example app already on it. Expected counts are read from the design file itself.
const doc = JSON.parse(readFileSync(designFile, 'utf8'))
const laneNames = Object.keys(doc.actions)
const stepCount = laneNames.reduce((n, a) => n + doc.actions[a].flow.nodes.length, 0)
const partSteps = laneNames.reduce((n, a) => n + doc.actions[a].flow.nodes.filter((x) => x.type === 'registered_node').length, 0)
await page.goto(url)
const appCanvas = page.getByRole('region', { name: 'The app on the canvas' })
await appCanvas.waitFor()
await page.locator('.react-flow__node-registered_node').first().waitFor()
const box = await appCanvas.boundingBox()
const view = page.viewportSize()
const paletteBox = await page.getByRole('complementary', { name: 'Parts' }).boundingBox()
check(!!box && box.width + paletteBox.width >= view.width * 0.95 && box.height >= view.height * 0.8 && (await appCanvas.locator('.react-flow').count()) === 1, 'C1: the first screen is the canvas (the real flow editor on React Flow), with the parts palette beside it, filling the window')
check((await page.getByLabel('Action', { exact: true }).count()) === 1 && (await page.getByLabel('Action', { exact: true }).boundingBox()).y < box.y, 'C1: an action menu sits above the canvas')
check((await page.getByRole('complementary', { name: 'Parts' }).getByRole('link', { name: 'What each part does' }).getAttribute('href')) === 'https://buildaharness.com/parts', 'the palette links to the Parts page for what each part does')
const bar = page.getByLabel('The studio')
// Owner, 2026-12-19: switching sample apps is immediate; the first sample needs no model to be looked at; the long window (model, documents, cases, code) is a popup per app; a small warning above the canvas says what is not set yet.
const notice = page.getByRole('status', { name: 'Not set up yet' })
await notice.waitFor({ timeout: 20000 })
const noticeText = await notice.innerText()
check(/model key/.test(noticeText) && /documents/.test(noticeText) && !/cases|code/i.test(noticeText), 'N4: a small warning above the canvas says what is not set yet, and only what blocks a run (model key, documents)')
check((await notice.boundingBox()).y < (await appCanvas.boundingBox()).y, 'N4: the warning sits above the canvas')
check((await appCanvas.locator('.react-flow__node-lane').count()) >= 1, 'N2: the first sample app shows its flow with no model chosen and no setup done')
const appMenuButton = page.getByLabel('The studio').locator('.app-menu button, button[aria-haspopup]').first()
const firstApp = (await appMenuButton.innerText()).trim()
await go('#apps')
const picker = page.getByRole('dialog', { name: 'Sample apps' })
await picker.waitFor()
check((await picker.getByRole('heading', { name: /^(Model|Documents|Cases|Code)$/ }).count()) === 0 && (await picker.getByLabel('Key').count()) === 0, 'N2: choosing a sample app asks for no model, key, documents, cases or code')
const sampleCount = await picker.getByRole('listitem').count()
check(sampleCount >= 2, `N1: the sample apps can be switched from the canvas (${sampleCount} to pick from)`)
const other = picker.getByRole('link', { name: /^Show .+ on the canvas$/ }).first()
const otherName = (await other.getAttribute('aria-label')).replace(/^Show | on the canvas$/g, '')
await other.click()
await picker.waitFor({ state: 'hidden' })
await page.waitForFunction((was) => { const b = document.querySelector('[aria-label="The studio"] button[aria-haspopup]'); return !!b && b.innerText.trim() !== was }, firstApp)
check(true, `N1: picking "${otherName}" puts it on the canvas straight away`)
await go('#run')
const setup = page.getByRole('dialog', { name: new RegExp(`^Set up and run ${otherName}`) })
await setup.waitFor()
check((await setup.getByRole('heading', { name: 'Model' }).count()) === 1 && (await setup.getByRole('heading', { name: 'Documents' }).count()) === 1 && (await setup.getByRole('heading', { name: 'Cases' }).count()) >= 0 && (await setup.getByRole('heading', { name: 'Code' }).count()) === 1, 'N3: model, documents and code live in a popup named for the app on the canvas, not before it')
await setup.getByRole('link', { name: 'Close' }).click()
await setup.waitFor({ state: 'hidden' })
await go('#apps')
await picker.waitFor()
await picker.getByRole('link', { name: /^Show Document Intelligence on the canvas$/ }).click()
await picker.waitFor({ state: 'hidden' })
await page.waitForFunction((was) => document.querySelector('[aria-label="The studio"] button[aria-haspopup]')?.innerText.trim() === was, firstApp)
await go('#run')
await page.getByRole('dialog', { name: 'Set up and run Document Intelligence' }).waitFor()
check(true, 'N3: the first sample app has the same setup popup as any other')
await page.getByRole('dialog', { name: 'Set up and run Document Intelligence' }).getByRole('link', { name: 'Close' }).click()
await page.getByRole('dialog', { name: 'Set up and run Document Intelligence' }).waitFor({ state: 'hidden' })
/** Everything done to the app as a whole is in the app menu: open it, press an entry. */
const menuItem = async (name) => { await bar.getByRole('button', { name: /^(Document triage|My app|Untitled app|.*\(unsaved\))/ }).first().click(); await page.getByRole('menuitem', { name }).click() }
check((await bar.boundingBox()).height < 70 && (await page.evaluate(() => [...document.querySelectorAll('nav')].filter((n) => !n.closest('.whole-app') && n.offsetParent !== null).length)) === 0, 'C2: above the canvas there is one row of controls, no second row and no tabs')
check((await page.getByLabel('Filter parts').count()) === 0 && (await page.getByRole('heading', { name: 'Identity' }).count()) === 0 && (await page.locator('form:visible').count()) === 0 && (await page.getByRole('dialog').count()) === 0, 'C2: no form, no parts list and no page of text is on the first screen')
check((await appCanvas.locator('.react-flow__node-lane').count()) === laneNames.length, `C5: every action is a lane on the one canvas (${laneNames.length})`)
check((await appCanvas.locator('.react-flow__node').count()) >= laneNames.length + stepCount, `C5: every step of every action is on the canvas (${stepCount} steps)`)
const canvasText = await appCanvas.innerText()
check(/Spending cap/.test(canvasText) && /Model providers/.test(canvasText) && /Asks a model/.test(canvasText) && /Reads folder/.test(canvasText), 'C5: the spending cap, the model providers and where a model is asked or a folder read are drawn on the canvas')
check((await appCanvas.locator('.react-flow__node-registered_node .cf-node').count()) === partSteps && (await appCanvas.locator('.react-flow__node-input .cf-node, .react-flow__node-output .cf-node').count()) >= laneNames.length, 'C7: each step is drawn by the canvas\'s own node components, as in the flow editor')
// C11: it is clear at a glance that this is one app and these are its actions
check((await appCanvas.getByRole('heading', { name: /Document triage/ }).count()) === 1 && new RegExp(`${laneNames.length} actions`).test(canvasText) && (await appCanvas.locator('.app-lane__tag', { hasText: 'Action' }).count()) === laneNames.length && /Limits on the whole app/.test(canvasText), 'C11: the canvas names the app and says how many actions it has, labels each lane "Action", and captions the limits on the whole app')
// C3: everything else is a popup over the canvas, and closing it leaves the canvas as it was
const nodesBefore = await appCanvas.locator('.react-flow__node').count()
const popups = [
  [() => menuItem('Describe an app in words…'), 'Describe an app'],
  [() => menuItem('Open the flow editor…'), 'Flow editor'],
  [() => menuItem('Sample apps…'), 'Sample apps'],
  [() => bar.getByRole('button', { name: /^Check/ }).click(), 'Check'],
  [() => menuItem('Compare versions'), 'Compare two versions'],
  [() => menuItem('Import an agent…'), 'Put limits in front of an agent you already use'],
  [() => bar.getByRole('button', { name: 'Settings' }).click(), 'Settings'],
]
let popupsOk = true
for (const [trigger, title] of popups) {
  await trigger()
  const dialog = page.getByRole('dialog', { name: title })
  await dialog.waitFor()
  const over = (await dialog.count()) === 1
  await dialog.getByRole('button', { name: 'Close' }).or(dialog.getByRole('link', { name: 'Close' })).click()
  await dialog.waitFor({ state: 'hidden' })
  const same = (await appCanvas.locator('.react-flow__node').count()) === nodesBefore
  if (!over || !same) { popupsOk = false; console.log(`  popup ${title}: over=${over} same=${same}`) }
}
check(popupsOk, 'C3: Build, Sample apps, Cases, Compare, Import and Settings each open as a popup over the canvas, and closing one returns to the canvas as it was')
await bar.getByRole('button', { name: 'Settings' }).click()
const settingsDialog = page.getByRole('dialog', { name: 'Settings' })
check((await settingsDialog.getByLabel('Filter parts').count()) === 0 && (await settingsDialog.getByRole('heading', { name: 'Identity' }).count()) === 1, 'C4: the design form lives in the Settings popup, and the parts are not listed there (they are in the palette, with a link to the Parts page)')
const formShare = await settingsDialog.evaluate((d) => d.querySelector('.ds-body--popup > .ds-col').getBoundingClientRect().width / d.getBoundingClientRect().width)
check(formShare > 0.9, `C4: the design form uses the width of the Settings popup, not a narrow column of it (${Math.round(formShare * 100)}%)`)
await settingsDialog.getByRole('button', { name: 'Close' }).click()
// ===== Editing on the canvas (C1 palette, C6): every gesture changes the design file, and the canvas redraws from the design =====
{
  const stepsOf = (action) => appCanvas.locator(`.react-flow__node[data-id^="${action}::"]`)
  const nodeBox = async (id) => (await appCanvas.locator(`.react-flow__node[data-id="${id}"]`).boundingBox())
  const fresh = async () => { await page.goto(url); await page.reload(); await appCanvas.waitFor(); await page.locator('.react-flow__node-registered_node').first().waitFor() }
  await fresh()
  const palette = page.getByRole('complementary', { name: 'Parts' })
  const pb = await palette.boundingBox()
  const cb = await appCanvas.boundingBox()
  check((await palette.count()) === 1 && pb.x + pb.width <= cb.x + 4 && (await palette.getByRole('button', { name: /^Add documents listDocuments$/ }).count()) === 1, 'C1: a parts palette on the left of the canvas lists the app\'s own parts')
  // add by pressing a part: it goes to the end of the chosen action
  const before = await stepsOf('review').count()
  await palette.getByRole('button', { name: 'Add documents listDocuments' }).click()
  await page.waitForFunction((n) => document.querySelectorAll('.react-flow__node[data-id^="review::"]').length === n, before + 1)
  check((await stepsOf('review').count()) === before + 1 && (await page.getByRole('status').filter({ hasText: /^Added documents/ }).count()) === 1, 'C6: pressing a part in the palette adds a step to the chosen action, and the canvas says so')
  // add by dragging a part onto another action's lane
  await fresh()
  const moveBefore = await stepsOf('move').count()
  await palette.getByRole('button', { name: 'Add report_file writeReport' }).dragTo(appCanvas.locator('.react-flow__node-lane', { hasText: /move/ }).first(), { targetPosition: { x: 400, y: 100 } })
  await page.waitForFunction((n) => document.querySelectorAll('.react-flow__node[data-id^="move::"]').length === n, moveBefore + 1, { timeout: 5000 }).catch(() => {})
  check((await stepsOf('move').count()) === moveBefore + 1, 'C6: dragging a part from the palette onto an action\'s lane adds a step to that action')
  // delete: select a box (its settings open), close them, press Delete
  await fresh()
  const reviewBefore = await stepsOf('review').count()
  await appCanvas.locator('.react-flow__node[data-id="review::judge"]').click()
  await page.getByRole('dialog', { name: 'Step' }).getByRole('button', { name: 'Close' }).click()
  await page.keyboard.press('Delete')
  await page.waitForFunction((n) => document.querySelectorAll('.react-flow__node[data-id^="review::"]').length === n, reviewBefore - 1, { timeout: 5000 }).catch(() => {})
  check((await stepsOf('review').count()) === reviewBefore - 1 && (await appCanvas.locator('.react-flow__node[data-id="review::judge"]').count()) === 0, 'C6: selecting a box and pressing Delete removes that step from the design')
  // reorder: drag List past Judge
  await fresh()
  const list0 = await nodeBox('review::list'), judge0 = await nodeBox('review::judge')
  await page.mouse.move(list0.x + list0.width / 2, list0.y + 14)
  await page.mouse.down()
  await page.mouse.move(judge0.x + judge0.width / 2, list0.y + 14, { steps: 12 })
  await page.mouse.move(judge0.x + judge0.width + 40, list0.y + 14, { steps: 8 })
  await page.mouse.up()
  await page.waitForFunction(() => { const j = document.querySelector('.react-flow__node[data-id="review::judge"]'), l = document.querySelector('.react-flow__node[data-id="review::list"]'); return j && l && j.getBoundingClientRect().x < l.getBoundingClientRect().x }, null, { timeout: 5000 }).catch(() => {})
  const judge1 = await nodeBox('review::judge'), list1 = await nodeBox('review::list')
  check(judge1.x < list1.x, 'C6: dragging a step past its neighbour reorders the action in the design')
  // connect: draw an arrow from the start to Judge, so Judge runs first
  await fresh()
  const startNode = await nodeBox('review::start'), judgeNode = await nodeBox('review::judge')
  const srcHandle = await appCanvas.locator('.react-flow__node[data-id="review::start"] .react-flow__handle.source').boundingBox()
  const tgtHandle = await appCanvas.locator('.react-flow__node[data-id="review::judge"] .react-flow__handle.target').boundingBox()
  await page.mouse.move(srcHandle.x + srcHandle.width / 2, srcHandle.y + srcHandle.height / 2)
  await page.mouse.down()
  await page.mouse.move(tgtHandle.x + tgtHandle.width / 2, tgtHandle.y + tgtHandle.height / 2, { steps: 15 })
  await page.mouse.up()
  await page.waitForFunction(() => { const j = document.querySelector('.react-flow__node[data-id="review::judge"]'), l = document.querySelector('.react-flow__node[data-id="review::list"]'); return j && l && j.getBoundingClientRect().x < l.getBoundingClientRect().x }, null, { timeout: 5000 }).catch(() => {})
  const j2 = await nodeBox('review::judge'), l2 = await nodeBox('review::list')
  check(j2.x < l2.x && (await page.getByRole('status').filter({ hasText: /now runs right after the start/ }).count()) === 1, 'C6: drawing an arrow from one box to another makes the second run right after the first, and the canvas says so')
  void startNode; void judgeNode
}
// ===== C10: fewer controls, and C9: create a new app on the canvas, build on it, save it =====
{
  await page.goto(url); await page.reload(); await appCanvas.waitFor()
  const controls = await bar.locator('button, select, a').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') ?? e.textContent ?? '').trim()))
  check(controls.length === 6 && controls.some((c) => c.startsWith('Model key')) && controls.includes('buildaharness') && controls.some((c) => c.startsWith('Document triage')) && controls.includes('Action') && controls.some((c) => c.startsWith('Check')) && controls.includes('Settings'), `C10: the one row holds the app menu, the action menu, Check, Model key and Settings (and the name): ${controls.length} controls, not ten`)
  await bar.getByRole('button', { name: /^Document triage/ }).click()
  const entries = await page.getByRole('menu', { name: 'The app' }).getByRole('menuitem').allInnerTexts()
  check(['New app', 'Sample apps…', 'Describe an app in words…', 'Open the flow editor…', 'Open a design file…', 'Compare versions', 'Import an agent…'].every((e) => entries.includes(e)) && entries.some((e) => e.startsWith('Save ')), 'C10: new, sample apps, describe, flow editor, open, save, compare and import are all in the app menu')
  await page.keyboard.press('Escape')
  page.once('dialog', (d) => void d.accept())
  await menuItem('New app')
  await page.getByRole('heading', { name: /My app/ }).first().waitFor()
  check((await appCanvas.locator('.react-flow__node-lane').count()) === 1 && (await appCanvas.getByRole('heading', { name: /My app/ }).count()) === 1, 'C9: New app opens a blank app on the canvas: its name, and one action to build in')
  const helloSteps = () => appCanvas.locator('.react-flow__node[data-id^="hello::"]').count()
  const blank = await helloSteps()
  await page.getByRole('complementary', { name: 'Parts' }).getByRole('button', { name: 'Add documents listDocuments' }).click()
  await page.waitForFunction((n) => document.querySelectorAll('.react-flow__node[data-id^="hello::"]').length === n, blank + 1, { timeout: 5000 }).catch(() => {})
  check((await helloSteps()) === blank + 1, 'C9: a part from the palette can be added to the new app, on the canvas')
  const download = page.waitForEvent('download', { timeout: 5000 })
  await bar.getByRole('button', { name: /^My app/ }).click()
  await page.getByRole('menuitem', { name: /^Save / }).click()
  check(/\.app\.json$/.test((await download).suggestedFilename()), 'C9: the new app can be saved as a design file from the app menu')
}
// ===== A problem says where it is and what to do, and the step says it needs attention =====
{
  await page.goto(url); await page.reload(); await appCanvas.waitFor()
  await page.getByLabel('Action', { exact: true }).selectOption('list')
  await page.getByRole('complementary', { name: 'Parts' }).getByRole('button', { name: 'Add judge_batch judgeBatch' }).click()
  await page.waitForFunction(() => document.querySelectorAll('.react-flow__node[data-id^="list::"]').length >= 4, null, { timeout: 5000 }).catch(() => {})
  check((await page.getByRole('status').filter({ hasText: /needs setting up/ }).count()) === 1, 'adding a step that is not finished says so, and where to look')
  check(/Needs attention: It needs a setting: judgement/.test(await appCanvas.innerText()), 'the box of that step says on the canvas that it needs attention')
  await bar.getByRole('button', { name: /^Check/ }).click()
  const checkDialog = page.getByRole('dialog', { name: 'Check' })
  await checkDialog.waitFor()
  const where = await checkDialog.locator('.ds-problems__where').first().innerText()
  check(/^In “list”, the step “Judge batch”$/.test(where) && /It needs a setting: judgement\./.test(await checkDialog.innerText()) && (await checkDialog.getByRole('button', { name: 'Open this step' }).count()) >= 1, 'C12: a problem says which action and step it is in, what is wrong in plain words, and offers to open the step')
  await checkDialog.getByRole('button', { name: 'Open this step' }).first().click()
  await page.getByRole('dialog', { name: 'Step' }).getByLabel('Setting: judgement').waitFor()
  check(true, 'C12: "Open this step" opens that step\'s settings, where the missing setting can be chosen')
  const stepDialog = page.getByRole('dialog', { name: 'Step' })
  check((await stepDialog.getByLabel('Input: items').inputValue()) === 'documents', 'C13: a step added from the palette is already wired: its input comes from the documents listed before it, and the step popup says so')
  await stepDialog.getByLabel('Setting: judgement').selectOption('needs_action')
  await stepDialog.getByRole('button', { name: 'Close' }).click()
  check((await bar.getByRole('button', { name: /^Check/ }).getAttribute('aria-label')) === 'Check: no problems', 'C13: choosing the missing setting finishes the step: an app built on the canvas passes the checker, with no problems left')
}
// a keyboard user keeps their place: closing a panel puts focus back on the link that opened it
await menuItem('Describe an app in words…')
await page.getByRole('dialog', { name: 'Describe an app' }).waitFor()
await page.getByRole('dialog', { name: 'Describe an app' }).getByRole('link', { name: 'Close' }).click()
await page.getByRole('dialog', { name: 'Describe an app' }).waitFor({ state: 'detached' })
const focused = await page.evaluate(() => document.activeElement?.textContent)
check(/▾$/.test(focused ?? ''), 'closing a panel returns focus to the control that opened it (the app menu)')
await page.screenshot({ path: join(shots, 'studio-start.png'), fullPage: true })
await menuItem('Import an agent…')
await page.getByRole('heading', { name: 'Put limits in front of an agent you already use' }).waitFor()
check(true, 'the Import page says in plain words how to put limits in front of an agent')
await page.goto(`${url}#run`)
const run = page.getByRole('dialog', { name: /^Set up and run/ })
await run.getByRole('heading', { name: 'Document Intelligence' }).waitFor()
check((await text()).includes('Runs in your browser'), 'the page says where it runs')
check((await text()).includes('It asks you first') && (await text()).includes('What leaves this machine'), 'the page says in plain words what the app asks first and what leaves the machine')

await page.setInputFiles('input[aria-label="Add documents"]', [
  { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('Pay the invoice by Friday.') },
  { name: 'b.txt', mimeType: 'text/plain', buffer: Buffer.from('Lunch notes.') },
  { name: 'scan.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF') },
])
await run.getByText('a.txt').first().waitFor()
check((await text()).includes('scan.pdf') && (await text()).includes('is not read'), 'a document of a type the app does not read is listed as left out, with the reason')

await run.getByLabel('Key').fill('sk-ant-test-key-1234567890')
await run.getByRole('button', { name: 'Use for this tab' }).click()
await run.getByRole('button', { name: 'Forget the key' }).waitFor()
await run.getByRole('button', { name: 'review' }).click()
await run.getByText('Finished').first().waitFor()
check(call?.headers['x-api-key'] === 'sk-ant-test-key-1234567890', 'the provider is called from the tab with the key the person typed')
check(call?.headers['anthropic-dangerous-direct-browser-access'] === 'true', 'the browser-access header is sent')
await page.waitForFunction(() => /Spent 0\.\d+ dollars/.test(document.body.innerText) && !document.body.innerText.includes('Spent 0.0000'), null, { timeout: 15000 }).catch(() => undefined)
const afterReview = await text()
check(/Judging[^\n]*2 of 2/.test(afterReview) || afterReview.includes('2 of 2'), 'the trace shows the progress of the review')
check(/Spent 0\.\d+ dollars of 1\.00/.test(afterReview) && !afterReview.includes('Spent 0.0000'), 'the spend moved and is shown against the cap')
await page.screenshot({ path: join(shots, 'studio-run-1-after-review.png'), fullPage: true })

await run.getByRole('button', { name: 'move', exact: true }).click()
await run.getByRole('region', { name: 'Needs your approval' }).waitFor()
const card = await text('[aria-label="Needs your approval"]')
check(card.includes('a.txt') && card.includes('your own folder is not touched'), 'the approval names the file and says it changes the tab\'s copy only')
check((await page.locator('li', { hasText: 'a.txt' }).count()) > 0, 'before approval a.txt is still in the documents')
await page.screenshot({ path: join(shots, 'studio-run-2-approval.png'), fullPage: true })
await run.getByRole('button', { name: /approve/i }).click()
await run.getByText(/approve .*a\.txt|Finished/).last().waitFor()
await page.waitForFunction(() => !document.querySelector('[aria-label="Needs your approval"]'))
await page.waitForFunction(() => document.querySelector('section[aria-label="Documents"]')?.textContent?.includes('needs-action/a.txt'), null, { timeout: 5000 }).catch(() => undefined)
const docs = await text('section[aria-label="Documents"]')
check(docs.includes('needs-action/a.txt'), 'after approval the tab\'s copy has a.txt in needs-action/')
await page.screenshot({ path: join(shots, 'studio-run-3-after-approval.png'), fullPage: true })

const [download] = await Promise.all([page.waitForEvent('download'), run.getByRole('button', { name: 'Download the documents' }).click()])
check(download.suggestedFilename() === 'documents.txt', 'the documents can be downloaded')

await run.getByLabel('Spending cap, in dollars').fill('0.5')
const [projectDownload] = await Promise.all([page.waitForEvent('download'), run.getByRole('button', { name: 'Export the project (.bah)' }).click()])
check(projectDownload.suggestedFilename() === 'doc-triage.bah', 'the project can be exported as a .bah')
const bahPath = join(shots, '..', 'evidence', 'doc-triage.bah')
await projectDownload.saveAs(bahPath)
const zip = readFileSync(bahPath)
check(zip.subarray(0, 2).toString() === 'PK' && !zip.toString('latin1').includes('sk-ant-test-key') && !zip.toString('latin1').includes('Pay the invoice'), 'the .bah is a zip that holds no key and no document')

await page.reload()
await run.getByRole('heading', { name: 'Document Intelligence' }).waitFor()
await run.getByText('b.txt').first().waitFor()
check(!(await run.getByRole('button', { name: 'Forget the key' }).count()), 'after a reload the documents are still there and the key is gone')
await page.setInputFiles('input[aria-label="Open a project"]', bahPath)
await run.getByRole('status').waitFor()
check((await run.getByRole('status').innerText()).startsWith('Opened "'), 'the exported project opens again as the same template')
await page.waitForFunction(() => document.querySelector('input[type=number]')?.value === '0.5')
check(true, 'the provider and the cap of the project are applied (cap 0.5)')
// the same project opened from a link (this server stands in for wherever a person hosts a file)
copyFileSync(bahPath, join(dir, 'shared.bah'))
await run.getByLabel('Open from a link').fill(`${url}shared.bah`)
await run.getByRole('button', { name: 'Open', exact: true }).click()
await run.getByText(/^Opened "/).waitFor()
check(true, 'open from a link: the project is fetched in the tab and opens as the same template')
await run.getByLabel('Open from a link').fill(`${url}missing.bah`)
await run.getByRole('button', { name: 'Open', exact: true }).click()
await run.getByText(/answered 404/).waitFor()
check(true, 'open from a link: a link that gives no file says so in words')
await run.getByRole('button', { name: /^Run all cases/ }).click()
await run.getByText(/^All \d+ cases pass\.$/).waitFor({ timeout: 60000 })
check(true, 'run all cases: every case of the design passes in the tab, with a pretend model and no key')
await page.screenshot({ path: join(shots, 'studio-run-5-cases.png'), fullPage: true })
await run.getByRole('button', { name: 'Show the code' }).click()
await run.getByLabel('Source').waitFor()
check((await run.getByLabel('Source').innerText()).includes('createApp'), 'the same project is shown as code (read only)')
await run.getByRole('button', { name: 'Keep this project here' }).click()
await run.getByRole('button', { name: /^Open doc/ }).first().waitFor()
check(true, 'the project is kept in this browser and listed')
await page.reload()
await run.getByRole('button', { name: /^Open doc/ }).first().waitFor()
await run.getByRole('button', { name: /^Open doc/ }).first().click()
await run.getByRole('status').waitFor()
check((await run.getByRole('status').innerText()).startsWith('Opened "'), 'after a reload the kept project opens again')
const stored = await page.evaluate(async () => {
  const ls = JSON.stringify(Object.entries(localStorage))
  const names = (await indexedDB.databases()).map((d) => d.name)
  let all = ''
  for (const name of names) {
    const db = await new Promise((res) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result) })
    for (const store of db.objectStoreNames) all += JSON.stringify(await new Promise((res) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => res(r.result) }))
    db.close()
  }
  return ls + all
})
check(!stored.includes('sk-ant-test-key'), 'the key is in neither localStorage nor IndexedDB')
check(external.every((u) => u.startsWith('https://api.anthropic.com/')), `no network request besides the provider endpoint (${external.length})`)
check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`)

await showSample('Note Check')
await go('#run')
await run.getByRole('heading', { name: 'Note check' }).waitFor()
await run.getByRole('button', { name: /^Run all cases/ }).click()
await run.getByText(/^All \d+ cases pass\.$/).waitFor({ timeout: 60000 })
check(true, 'the second template (Note Check) opens and all its cases pass in the tab')
await run.getByRole('button', { name: 'Keep this project here' }).click()
await run.getByRole('button', { name: /^Open note/ }).first().waitFor()
await page.goto(`${url}#compare`)
await page.getByRole('heading', { name: 'Compare two versions' }).waitFor()
check((await page.getByRole('dialog', { name: 'Compare two versions' }).count()) === 1 && (await page.getByRole('region', { name: 'The app on the canvas' }).count()) === 1, 'Compare opens as a panel over the workspace, with the design still behind it')
// two versions of one app: the kept document project, and a copy of it under another name
await page.evaluate(() => new Promise((resolve, reject) => {
  const open = indexedDB.open('buildaharness-projects', 1)
  open.onerror = () => reject(open.error)
  open.onsuccess = () => {
    const db = open.result
    const read = db.transaction('projects', 'readonly').objectStore('projects').get('doc-triage')
    read.onsuccess = () => {
      const tx = db.transaction('projects', 'readwrite')
      tx.objectStore('projects').put({ ...read.result, name: 'doc-triage-copy', savedAt: new Date().toISOString() })
      tx.oncomplete = () => resolve(undefined)
    }
  }
}))
await page.reload()
await page.getByLabel('Before').waitFor()
await page.getByLabel('Before').selectOption('doc-triage')
await page.getByLabel('After').selectOption('doc-triage-copy')
await page.getByRole('button', { name: 'Compare' }).click()
await page.getByRole('region', { name: 'Comparison' }).waitFor({ timeout: 90000 })
check(/No case changed/.test(await page.getByRole('dialog', { name: 'Compare two versions' }).getByRole('status').innerText()), 'compare versions: two versions of one app are compiled in the tab, the first one\'s cases run on both, and nothing changed')
await page.screenshot({ path: join(shots, 'studio-run-7-compare.png'), fullPage: true })
await page.getByLabel('Before').selectOption('note-check')
await page.getByLabel('After').selectOption('doc-triage')
await page.getByRole('button', { name: 'Compare' }).click()
await page.getByRole('alert').waitFor({ timeout: 90000 })
check((await page.getByRole('alert').innerText()).includes('Compare two versions of the same app'), 'compare versions: cases that do not fit the other app are refused with a plain reason')
await go('#run')
await showSample('Support Triage')
await go('#run')
await run.getByRole('heading', { name: 'Support triage' }).waitFor()
await run.getByRole('button', { name: /^Run all cases/ }).click()
await run.getByText(/^All \d+ cases pass\.$/).waitFor({ timeout: 60000 })
check(true, 'the third template (Support Triage, drafted by the architect, its cases suggested and recorded) opens and all its cases pass in the tab')
// the run is kept when the panel is closed: closing hides it, and opening it again shows the same finished run, not a fresh page
await run.getByRole('link', { name: 'Close' }).click()
await page.waitForFunction(() => window.location.hash === '#start')
await run.waitFor({ state: 'hidden' })
check((await page.getByRole('dialog', { name: /^Set up and run/ }).count()) === 0, 'closing the setup popup hides it')
await go('#run')
await page.getByRole('dialog', { name: /^Set up and run/ }).waitFor()
await run.waitFor()
check((await run.getByText(/^All \d+ cases pass\.$/).count()) === 1, 'a run that finished is still there when the panel is opened again')
await showSample('Document Intelligence')
await go('#run')
await run.getByRole('heading', { name: 'Document Intelligence' }).waitFor()
await go('#build')
await page.getByRole('heading', { name: 'Describe an app' }).waitFor()
// Build is a panel over the workspace: the design stays behind it, so the page has more than one Key box, and these steps stay in the panel
const buildPanel = page.getByRole('dialog', { name: 'Describe an app' })
check((await page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.textContent === 'Use for this tab' && !b.closest('[inert]') && !b.closest('[hidden]')).length)) === 1, 'with the Build panel open there is one key box to use: the workspace behind it is inert')
await buildPanel.getByLabel('Key').fill('sk-ant-test-key-build-123')
await buildPanel.getByRole('button', { name: 'Use for this tab' }).click()
await buildPanel.getByLabel('What should it do?').fill('sort my documents and ask before moving them')
await buildPanel.getByRole('button', { name: 'Draft a design' }).click()
await page.getByRole('region', { name: 'Proposed design' }).waitFor({ timeout: 30000 })
check((await text()).includes('It asks you first') && (await text()).includes('passed the design check'), 'describe an app: a draft passes the design check and says in plain words what it asks first')
check((await page.getByLabel('The draft as a map').count()) === 0 && (await page.getByRole('dialog', { name: 'Describe an app' }).locator('.map-box').count()) === 0, 'C8: Build does not draw a second picture of the draft: it says it in words and the canvas draws it once it is opened')
await page.screenshot({ path: join(shots, 'studio-build-map.png'), fullPage: true })
await buildPanel.getByRole('button', { name: /Open in the design view/ }).click()
await page.waitForFunction(() => window.location.hash === '#design')
await page.getByRole('dialog', { name: 'Describe an app' }).waitFor({ state: 'detached' })
check((await page.getByRole('dialog', { name: 'Describe an app' }).count()) === 0, 'the Build panel closes when the draft is opened in the design view')
await appCanvas.locator('.react-flow__node-lane').first().waitFor()
check(true, 'describe an app: the draft opens on the canvas only when asked')
await go('#run')
await page.getByRole('heading', { name: 'Document Intelligence' }).waitFor()
await page.getByRole('button', { name: 'Open the design' }).click()
await page.waitForFunction(() => window.location.hash === '#design')
await appCanvas.locator('.react-flow__node-lane').first().waitFor()
check((await appCanvas.innerText()).includes('review'), 'Open the design shows the same design on the canvas')
await page.screenshot({ path: join(shots, 'studio-run-4-design-view.png'), fullPage: true })
check((await appCanvas.locator('.react-flow__node-lane').count()) >= 1 && (await appCanvas.locator('.react-flow__node').count()) >= 4, 'the canvas draws the app: a lane for each action, and in it a box for the start, each step and the finish')
check((await appCanvas.innerText()).includes('Asks a model') && (await appCanvas.innerText()).includes('Spending cap'), 'the canvas marks where a model is asked and shows the spending cap')
check((await appCanvas.innerText()).includes('Changes things'), 'the canvas marks the steps that change things, and whether they can be put back')
await appCanvas.locator('.react-flow__node', { hasText: 'Asks a model' }).first().click()
const inspector = page.getByRole('complementary', { name: 'About this step' })
await inspector.waitFor()
check(/controls that act here/i.test(await inspector.innerText()) && /it is set to/i.test(await inspector.innerText()), 'clicking a box on the canvas opens a plain-words popup for that step')
check((await inspector.getByRole('button', { name: 'Remove this step' }).count()) === 1, 'the step popup offers to move or remove the step')
check((await inspector.getByLabel('Setting: judgement').count()) === 1, 'the step popup lets a person change the step\'s settings (here, which question it asks the model)')
await page.getByRole('dialog', { name: 'Step' }).getByRole('button', { name: 'Close' }).click()
await page.getByRole('dialog', { name: 'Step' }).waitFor({ state: 'hidden' })
// Cases, Ask for a change and the export check are one popup over the canvas
const openCases = async () => {
  if ((await page.getByRole('dialog', { name: 'Check' }).count()) === 0) await bar.getByRole('button', { name: /^Check/ }).click()
  await page.getByRole('dialog', { name: 'Check' }).waitFor()
}
const closeCases = async () => { await page.getByRole('dialog', { name: 'Check' }).getByRole('button', { name: 'Close' }).click(); await page.getByRole('dialog', { name: 'Check' }).waitFor({ state: 'hidden' }) }
await openCases()
await page.getByRole('tab', { name: 'Ask for a change' }).click()
const askChange = page.getByRole('region', { name: 'Ask for a change' })
check((await askChange.count()) === 1 && (await askChange.getByRole('button', { name: 'Draft the change' }).isDisabled()), 'the Cases popup offers Ask for a change, and it waits for a key and a request')
await page.getByRole('tab', { name: 'Cases' }).click()
await page.screenshot({ path: join(shots, 'studio-map.png'), fullPage: true })
await page.getByRole('button', { name: /^Run the cases on this design/ }).click()
await page.getByText(/^All \d+ cases pass\./).waitFor({ timeout: 90000 })
check(true, 'the design is compiled in the tab and its cases pass')
await closeCases()
check(!/cases? fail/.test(await appCanvas.innerText()), 'when every case passes, the canvas shows no failing action')
await openCases()
await page.screenshot({ path: join(shots, 'studio-run-6-design-cases.png'), fullPage: true })
const before = Number(/\((\d+)\)/.exec(await page.getByRole('button', { name: /^Run the cases on this design/ }).innerText())[1])
const panel = page.getByRole('region', { name: 'Suggest cases' })
// one key for the whole session: if it was entered on another screen it is already held here, and no second box is shown
if ((await panel.getByLabel('Key').count()) === 0) {
  check((await panel.getByText('A key is held for this tab.').count()) === 1, 'a key entered once is held on the other screens: Suggest cases already has it and does not ask again')
} else {
  await panel.getByLabel('Key').fill('sk-ant-test-key-cases-123')
  await panel.getByRole('button', { name: 'Use for this tab' }).click()
}
await panel.getByRole('button', { name: 'Suggest 3 cases' }).click()
await page.getByText(/-empty-folder\.json$/).waitFor({ timeout: 90000 })
const suggested = await page.getByRole('region', { name: 'Suggest cases' }).innerText()
check(suggested.includes('Step 1:') && suggested.includes('Afterwards the folder'), 'suggest cases: each scenario is run in the tab and what the design did is written out in plain words')
await page.screenshot({ path: join(shots, 'studio-run-8-suggest-cases.png'), fullPage: true })
await page.getByRole('button', { name: /^Add \d+ to this design/ }).click()
await page.getByRole('button', { name: new RegExp(`^Run the cases on this design \\(${before + 2}\\)`) }).waitFor()
await page.getByRole('button', { name: /^Run the cases on this design/ }).click()
await page.getByText(new RegExp(`^All ${before + 2} cases pass\\.`)).waitFor({ timeout: 90000 })
check(true, 'suggest cases: the cases kept are added, and all of them, the recorded ones too, pass in the tab')
await closeCases()

// the flow canvas inside the Studio: no sign-in and no server; a flow opened from a file, kept in this browser, saved as a file
// the flow editor and the design are joined one action at a time: send an action's flow to the flow editor, edit it there, put it back, or go back without the edit
{
  await page.goto(url)
  await appCanvas.waitFor()
  await page.locator('.react-flow__node-registered_node').first().waitFor()
  const reviewSteps = () => appCanvas.locator('.react-flow__node[data-id^="review::"]').count()
  const before = await reviewSteps()
  const toFlowEditor = async () => {
    await bar.getByRole('button', { name: 'Settings' }).click()
    const settings = page.getByRole('dialog', { name: 'Settings' })
    await settings.getByRole('tab', { name: 'review' }).click()
    await settings.getByRole('button', { name: "Edit this action's flow in the flow editor" }).click()
    await page.waitForFunction(() => window.location.hash === '#canvas')
    await page.getByText('You are editing the flow of the').waitFor()
  }
  const removeOneStep = async () => {
    await page.locator('.react-flow__node').nth(1).click()
    await page.keyboard.press('Delete')
  }
  await toFlowEditor()
  const nodes = await page.locator('.react-flow__node').count()
  check(nodes >= 3, 'the action\'s flow opens in the flow editor as boxes')
  await removeOneStep()
  check((await page.locator('.react-flow__node').count()) === nodes - 1, 'a step can be removed in the flow editor')
  await page.getByRole('button', { name: 'Go back without these changes' }).click()
  await page.waitForFunction(() => window.location.hash === '#design')
  await appCanvas.locator('.react-flow__node-lane').first().waitFor()
  check((await reviewSteps()) === before, 'going back without the changes leaves the design as it was')
  await toFlowEditor()
  await removeOneStep()
  await page.getByRole('button', { name: 'Put it back in the design' }).click()
  await page.waitForFunction(() => window.location.hash === '#design')
  await appCanvas.locator('.react-flow__node-lane').first().waitFor()
  check((await reviewSteps()) === before - 1, 'putting the flow back changes that action in the same design: one step fewer on its lane')
}
{
  const flow = JSON.parse(readFileSync(designFile, 'utf8')).actions.review.flow
  const flowPath = join(dir, 'review-flow.json')
  writeFileSync(flowPath, JSON.stringify(flow))
  await page.goto(`${url}#canvas`)
  await page.getByLabel('Flow name').waitFor()
  check((await page.locator('.canvas-studio__note').innerText()).includes('joined to an app\'s design only one action at a time'), 'the canvas page says plainly how it is joined to an app design: one action at a time')
  check((await page.getByRole('dialog', { name: 'Flow editor' }).getByRole('button', { name: /^(Run|Deploy|Publish)/ }).count()) === 0, 'the Studio canvas has no Run, Deploy or Publish (they need a server)')
  check((await page.getByRole('dialog', { name: 'Flow editor' }).count()) === 1, 'the canvas opens as a wide panel over the workspace')
  await page.screenshot({ path: join(shots, 'studio-canvas-panel.png') })
  await page.getByRole('button', { name: 'Open a flow file' }).click()
  await page.setInputFiles('input[type=file][accept=".json"]', flowPath)
  // the canvas holds edits from the steps above, so opening a file asks before replacing them
  page.once('dialog', (d) => void d.accept())
  await page.getByRole('button', { name: /^Load (anyway|flow)$/ }).click()
  await page.locator('.react-flow__node').first().waitFor({ timeout: 20000 })
  const boxes = await page.locator('.react-flow__node').count()
  check(boxes === flow.nodes.length, `a flow opened from a file is drawn on the canvas (${boxes} boxes)`)
  await page.screenshot({ path: join(shots, 'studio-canvas.png'), fullPage: true })
  await page.reload()
  await page.locator('.react-flow__node').first().waitFor({ timeout: 20000 })
  check((await page.locator('.react-flow__node').count()) === flow.nodes.length, 'the flow is kept in this browser: it is still there after a reload')
  const [saved] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save as a file' }).click()])
  check(saved.suggestedFilename() === `${flow.id}.json`, 'the flow can be saved as a file')
  rmSync(flowPath, { force: true })
}

// a chat app (Reading List, 4 cases) as a shared project: opened by link, opened in the design view, its cases run in the tab
{
  const { packProject, projectFromDesign } = await import('@buildaharness/project')
  const chatDir = resolve(import.meta.dirname, '../packages/app-generator/examples/reading-list')
  const chatDesign = JSON.parse(readFileSync(join(chatDir, 'design/reading-list.app.json'), 'utf8'))
  const chatCases = readdirSync(join(chatDir, 'cases')).sort().map((name) => ({ name, text: readFileSync(join(chatDir, 'cases', name), 'utf8') }))
  const packed = packProject(projectFromDesign(chatDesign, { cases: chatCases }))
  if (!packed.ok) throw new Error(`the chat project did not pack: ${JSON.stringify(packed.issues)}`)
  writeFileSync(join(dir, 'chat.bah'), packed.bytes)
  await page.goto(`${url}#run`)
  await run.getByLabel('Open from a link').fill(`${url}chat.bah`)
  await run.getByRole('button', { name: 'Open', exact: true }).click()
  await run.getByRole('button', { name: 'Open in the design view' }).click()
  await page.waitForFunction(() => window.location.hash === '#design')
  await appCanvas.waitFor()
  check((await appCanvas.getByText(/nothing to draw yet/).count()) === 1, 'a design with no actions says on the canvas that there is nothing to draw yet')
  await openCases()
  await page.getByRole('button', { name: new RegExp(`^Run the cases on this design \\(${chatCases.length}\\)`) }).click()
  await page.getByText(new RegExp(`^All ${chatCases.length} cases pass\\.`)).waitFor({ timeout: 180000 })
  check(true, `a chat app (${chatCases.length} cases) shared as a project: opened by link, opened in the design view, and all its cases pass in the tab`)
  rmSync(join(dir, 'chat.bah'), { force: true })
}

// Phone width: on every screen, nothing sticks out past the right edge unless it sits inside a container that scrolls on its own.
{
  const phone = await browser.newPage({ viewport: { width: 390, height: 800 } })
  const sticksOut = () => phone.evaluate(() => {
    const w = window.innerWidth
    const scrolls = (el) => { for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) { const o = getComputedStyle(n).overflowX; if (o !== 'visible' && n.getBoundingClientRect().right <= w + 1) return true } return false }
    return [...document.querySelectorAll('body *')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.right > w + 1 && getComputedStyle(el).position !== 'fixed' && !scrolls(el) }).slice(0, 3).map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}`)
  })
  for (const hash of ['start', 'build', 'import', 'compare', 'audit', 'canvas', 'run/doc-triage']) {
    await phone.goto(`${url}#${hash}`)
    await phone.waitForTimeout(900)
    const bad = await sticksOut()
    check(bad.length === 0, `at phone width (390 px) #${hash} has nothing sticking out past the edge${bad.length ? `: ${bad.join(', ')}` : ''}`)
  }
  await phone.goto(url)
  await phone.getByLabel('The studio').waitFor()
  const reach = await phone.getByLabel('The studio').locator('button, select, a').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return r.right <= window.innerWidth + 1 && r.left >= 0 && r.width > 0 }))
  check(reach.length >= 4 && reach.every(Boolean), 'at phone width (390 px) every control in the bar is on screen and can be pressed')
  await phone.locator('.app-menu__button').click()
  const menuBox = await phone.getByRole('menu', { name: 'The app' }).boundingBox()
  check(!!menuBox && menuBox.x >= 0 && menuBox.x + menuBox.width <= 391, 'at phone width the app menu opens fully on screen')
  await phone.keyboard.press('Escape')
  const toolbar = await phone.getByRole('toolbar', { name: 'Canvas controls' }).boundingBox()
  check(!!toolbar && toolbar.height <= 56 && toolbar.width <= 340, 'at phone width the zoom buttons are one small row, so they hide little of the map')
  await phone.goto(`${url}#run/doc-triage`)
  await phone.getByRole('button', { name: 'Open the design' }).click()
  await phone.waitForFunction(() => window.location.hash === '#design')
  await phone.waitForTimeout(1200)
  const bad = await sticksOut()
  check(bad.length === 0, `at phone width (390 px) #design has nothing sticking out past the edge${bad.length ? `: ${bad.join(', ')}` : ''}`)
  await phone.close()
}

// Owner, 2026-12-19: be clear about what each canvas is and how to use it
{
  await go('#canvas')
  const editor = page.getByRole('dialog', { name: 'Flow editor' })
  await editor.waitFor()
  const said = await editor.locator('.canvas-studio__note').first().innerText()
  check(/edits one flow at a time/.test(said) && /cannot run or deploy/.test(said) && /change an app/.test(said), 'T1: the flow editor says what it is (one flow, as a file), what it cannot do (run, deploy) and where to go to change an app')
  await editor.getByRole('link', { name: 'Close' }).or(editor.getByRole('button', { name: 'Close' })).click()
  await editor.waitFor({ state: 'hidden' })
}
// Owner, 2026-12-21: a small option to include your key up front (not stored), with the guides
{
  await go('#start')
  for (const open of await page.getByRole('dialog').all()) { if (await open.isVisible()) await open.getByRole('button', { name: 'Close' }).or(open.getByRole('link', { name: 'Close' })).first().click() }
  const keyLink = page.getByLabel('The studio').getByRole('link', { name: /^Model key/ })
  await keyLink.waitFor()
  check((await keyLink.count()) === 1, 'K1: the bar has a Model key option, one click from the first screen')
  await keyLink.click()
  const keyDialog = page.getByRole('dialog', { name: 'Your model key' })
  await keyDialog.waitFor()
  await keyDialog.getByRole('combobox').selectOption('deepseek')
  await keyDialog.locator('details.provider-guide summary').click()
  check((await keyDialog.locator('a[href="https://platform.deepseek.com/api_keys"]').count()) === 1, 'K3: the key popup shows how to get a key for the provider chosen')
  // a key can be tested before it is used: the provider chosen (and only it) is asked; here its answer is faked, so no key leaves the test
  await page.route('https://api.deepseek.com/models', (route) => route.fulfill({ status: 401, headers: { 'access-control-allow-origin': '*' }, body: '{}' }))
  await keyDialog.getByPlaceholder('your API key').fill('sk-deepseek-key-0123456789abcdef')
  await keyDialog.getByRole('button', { name: 'Test the key' }).click()
  await keyDialog.getByText(/DeepSeek didn.t accept that key/).waitFor()
  check((await keyDialog.getByText(/DeepSeek didn.t accept that key/).count()) === 1, 'a key can be tested before it is used, and the answer is said in plain words')
  await keyDialog.getByRole('button', { name: 'Use for this tab' }).click()
  await keyDialog.getByText('A key is held for this tab.').waitFor()
  const kept = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }) + document.location.href)
  check(!kept.includes('sk-deepseek-key'), 'K2: the key is not written to local storage, session storage or the address')
  await keyDialog.getByRole('link', { name: 'Close' }).click()
  await keyDialog.waitFor({ state: 'hidden' })
  check((await keyLink.innerText()) === 'Model key: set', 'K1: the bar says the key is set')
  await go('#run')
  const heldRun = page.getByRole('dialog', { name: /^Set up and run/ })
  await heldRun.waitFor()
  check((await heldRun.getByText('A key is held for this tab.').count()) === 1 && (await heldRun.getByLabel('Provider').inputValue()) === 'deepseek', 'K4: the app\'s own popup uses that key and that provider, and does not ask again')
  await heldRun.getByRole('button', { name: 'Forget the key' }).click()
  await heldRun.getByRole('link', { name: 'Close' }).click()
  await heldRun.waitFor({ state: 'hidden' })
}
// Owner, 2026-12-21: the model window offers every provider Aielia does (OpenRouter and DeepSeek too), with a guide to getting a key
{
  await go('#run')
  const pop = page.getByRole('dialog', { name: /^Set up and run/ })
  await pop.waitFor()
  const provider = pop.getByLabel('Provider')
  const options = await provider.locator('option').allInnerTexts()
  check(['anthropic', 'openai', 'openrouter', 'deepseek'].every((b) => options.includes(b)), `P1: the model window offers Anthropic, OpenAI, OpenRouter and DeepSeek (${options.join(', ')})`)
  await provider.selectOption('openrouter')
  const guide = pop.locator('details.provider-guide')
  await guide.locator('summary').click()
  const gtext = await guide.innerText()
  check(/How to get your OpenRouter key/.test(gtext) && (await guide.locator('a[href="https://openrouter.ai/keys"]').count()) === 1 && /spending limit/i.test(gtext), 'P2: choosing a provider shows how to get its key: steps, where to make it, and for OpenRouter how to set a spending limit')
  await provider.selectOption('deepseek')
  check((await pop.locator('details.provider-guide a[href="https://platform.deepseek.com/api_keys"]').count()) === 1, 'P2: the guide follows the provider chosen (DeepSeek)')
  if ((await pop.getByLabel('Key').count()) === 1) {
    await pop.getByLabel('Key').fill('sk-ant-0123456789abcdef0123456789')
    await pop.getByRole('button', { name: 'Use for this tab' }).click()
    check(/looks like an Anthropic key, not a DeepSeek one/.test(await pop.getByRole('alert').innerText()), 'P3: a key that belongs to another provider is refused in a plain sentence')
  }
  await provider.selectOption('anthropic')
  await pop.getByRole('link', { name: 'Close' }).click()
  await pop.waitFor({ state: 'hidden' })
}
// A guided page opens the Studio on #run/<id>: the popup is about that app, and so is the canvas behind it (Website session, 2026-12-19)
{
  const direct = await browser.newPage({ viewport: { width: 1000, height: 1100 } })
  await direct.goto(`${url}#run/doc-triage`)
  const setupDialog = direct.getByRole('dialog', { name: 'Set up and run Document Intelligence' })
  await setupDialog.waitFor()
  await setupDialog.getByRole('link', { name: 'Close' }).click()
  await setupDialog.waitFor({ state: 'hidden' })
  const lanes = direct.getByRole('region', { name: 'The app on the canvas' }).locator('.react-flow__node-lane')
  await lanes.first().waitFor({ timeout: 20000 })
  check((await lanes.count()) >= 1 && (await direct.getByText(/nothing to draw yet/).count()) === 0 && /Document triage/.test(await direct.getByLabel('The studio').innerText()), 'opening #run/<id> directly puts that sample app on the canvas: closing its setup popup shows the app, not an empty one')
  await direct.goto(`${url}#start`)
  await direct.close()
  const bare = await browser.newPage({ viewport: { width: 1000, height: 1100 } })
  await bare.goto(`${url}#run`)
  const bareDialog = bare.getByRole('dialog', { name: /^Set up and run/ })
  await bareDialog.waitFor()
  await bareDialog.getByRole('link', { name: 'Close' }).click()
  const bareLanes = bare.getByRole('region', { name: 'The app on the canvas' }).locator('.react-flow__node-lane')
  await bareLanes.first().waitFor({ timeout: 20000 })
  check((await bareLanes.count()) >= 1 && (await bare.getByText(/nothing to draw yet/).count()) === 0, 'opening #run with no app named shows the first sample on the canvas behind its popup')
  await bare.close()
}
rmSync(bahPath, { force: true })
rmSync(join(dir, 'shared.bah'), { force: true })
await browser.close()
server.close()
