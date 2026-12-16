// A generated app running in a browser tab. Everything the app needs from its environment comes in through `Platform`
// (fs, dataDir, settings, client); this page supplies browser versions of all four. Nothing here is Node.
import { progressText, type AppEvent, type Decision } from '@buildaharness/runtime'
import { scriptedModel } from '@buildaharness/runtime/testkit'
import { localSettingsStore, openBrowserFs, type BrowserFs } from './browser-ports'
import { DESIGNS, DOCS, runAllCases, withUsage, type Design } from './designs'

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

let fs: BrowserFs
let design: Design = DESIGNS[0]!
let app: ReturnType<Design['create']>
let step = 0
const settingsStore = localSettingsStore('bah-run:')
/** The API key lives here, in this tab's memory, and nowhere else (not localStorage, not IndexedDB, not the design). */
let apiKey = ''

/** Scripted (keyless demo): the case's model script is the "provider". Live: the runtime's own client calls the provider from the tab. */
const mode = (): 'scripted' | 'live' => $<HTMLSelectElement>('mode').value as 'scripted' | 'live'
let scripted: ReturnType<typeof scriptedModel> | undefined

function buildApp(): void {
  const values = {
    [design.keys.folder]: DOCS,
    [design.keys.provider]: $<HTMLSelectElement>('provider').value,
    ...(mode() === 'live' && apiKey ? { [design.keys.apiKey]: apiKey } : {}),
    [design.keys.cap]: Number($<HTMLInputElement>('cap').value) || 0.5,
  }
  app = design.create(values, { fs, dataDir: '/data', settings: settingsStore, ...(mode() === 'scripted' && scripted ? { client: scripted } : {}) })
  $('actions').innerHTML = design.actions.map((a) => `<button data-action="${a}">${a}</button>`).join(' ')
}

function trace(kind: string, text: string): void {
  step += 1
  $('trace').insertAdjacentHTML('beforeend', `<li><span class="n">${step}</span><b>${esc(kind)}</b> ${esc(text)}</li>`)
}

function renderFiles(): void {
  const rows = fs.list().filter((f) => f.path.startsWith(`${DOCS}/`) || f.path.startsWith('/docs'))
  $('files').innerHTML = rows.length ? rows.map((f) => `<li>${esc(f.path.replace(`${DOCS}/`, ''))} <small>${f.size} bytes</small></li>`).join('') : '<li><i>no documents</i></li>'
}

async function renderSpend(): Promise<void> {
  try {
    const m = await app.model()
    $('spend').textContent = `$${m.meter.spentUsd().toFixed(4)} of $${(Number($<HTMLInputElement>('cap').value) || 0.5).toFixed(2)} cap`
  } catch {
    $('spend').textContent = '$0.0000 (no model made yet)'
  }
}

function showDecision(d: Decision): void {
  const items = (d.items ?? []).map((i) => `<li>${esc(i.label)}</li>`).join('')
  $('approvals').insertAdjacentHTML(
    'beforeend',
    `<div class="card" data-decision="${esc(d.id)}"><b>Needs approval:</b> ${esc(d.summary)}
      ${d.details ? `<pre>${esc(d.details)}</pre>` : ''}<ul>${items}</ul>
      ${(d.warnings ?? []).map((w) => `<p class="warn">Warning: ${esc(w)}</p>`).join('')}
      <p>${d.reversible ? 'Can be undone.' : 'This cannot be undone.'}</p>
      ${d.choices.map((c) => `<button data-choice="${c.id}" data-id="${esc(d.id)}" data-fp="${esc(d.fingerprint)}">${esc(c.label)}</button>`).join(' ')}</div>`,
  )
}

function follow(job: { subscribe(l: (e: AppEvent) => void): unknown; done: Promise<any> }, label: string): Promise<void> {
  trace('start', label)
  job.subscribe((e) => {
    if (e.kind === 'count' || e.kind === 'stage') trace(e.kind, progressText(e))
    else if (e.kind === 'note') trace('note', e.text)
    else if (e.kind === 'decision') {
      trace('decision', e.request.summary)
      showDecision(e.request)
    } else if (e.kind === 'failed') trace('failed', e.message)
    else if (e.kind === 'stopped') trace('stopped', '')
  })
  return job.done.then(async (outcome) => {
    trace('end', outcome.status)
    if (outcome.status === 'done') $('result').textContent = (design.lines(label.split(' ')[0]!, outcome.result).join('\n') || JSON.stringify(outcome.result, null, 2))
    if (outcome.status === 'failed') $('result').textContent = outcome.message
    await renderSpend()
    renderFiles()
  })
}

async function reset(clearFiles: boolean): Promise<void> {
  if (clearFiles) await fs.clear()
  $('trace').innerHTML = ''
  $('approvals').innerHTML = ''
  $('result').textContent = ''
  step = 0
}

async function loadCase(name: string): Promise<void> {
  const c = design.cases.find((x) => x.name === name)!
  await reset(true)
  for (const [path, text] of Object.entries(c.data.files ?? {})) await fs.writeTextFile(`${DOCS}/${path}`, text)
  scripted = scriptedModel(withUsage(c.data.model))
  buildApp()
  renderFiles()
  await renderSpend()
  $('case-note').textContent = `Case "${c.data.name}": ${Object.keys(c.data.files ?? {}).length} document(s) and a scripted model. Steps it runs in the test suite: ${c.data.steps.map((s) => ('run' in s ? s.run : 'decide' in s ? `decide ${s.decide}` : 'edit files')).join(', ')}.`
}

function fillCases(): void {
  $<HTMLSelectElement>('case').innerHTML = design.cases.map((c) => `<option value="${esc(c.name)}">${esc(c.name)}</option>`).join('')
}

async function selectDesign(id: string): Promise<void> {
  design = DESIGNS.find((d) => d.id === id)!
  fillCases()
  await loadCase($<HTMLSelectElement>('case').value)
  $('case-results').innerHTML = ''
}

async function main(): Promise<void> {
  fs = await openBrowserFs()
  $<HTMLSelectElement>('design').innerHTML = DESIGNS.map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('')
  $<HTMLSelectElement>('design').onchange = () => void selectDesign($<HTMLSelectElement>('design').value)
  $<HTMLSelectElement>('case').onchange = () => void loadCase($<HTMLSelectElement>('case').value)
  $<HTMLSelectElement>('mode').onchange = () => {
    $('live').hidden = mode() !== 'live'
    buildApp()
  }
  $<HTMLInputElement>('key').oninput = () => {
    apiKey = $<HTMLInputElement>('key').value
    buildApp()
  }
  $<HTMLInputElement>('upload').onchange = async () => {
    const input = $<HTMLInputElement>('upload')
    await reset(true)
    for (const file of Array.from(input.files ?? [])) await fs.writeTextFile(`${DOCS}/${file.name}`, await file.text())
    scripted = scriptedModel(withUsage(design.cases[0]!.data.model)) // the demo model only knows the sample case's documents
    buildApp()
    renderFiles()
    $('case-note').textContent = 'Uploaded documents are in the tab only. The scripted model answers for the sample documents; use Live with a key for yours.'
  }
  $('actions').onclick = (ev) => {
    const action = (ev.target as HTMLElement).dataset.action
    if (action) void follow(app.session.start(action as never), `${action} (run)`).catch((e) => trace('error', String(e)))
  }
  $('approvals').onclick = (ev) => {
    const b = ev.target as HTMLElement
    if (!b.dataset.choice) return
    b.closest('.card')?.remove()
    void follow(app.session.resolve(b.dataset.id!, { choice: b.dataset.choice as 'approve' | 'decline', fingerprint: b.dataset.fp! }), `${b.dataset.choice} (decision)`)
  }
  $('run-cases').onclick = async () => {
    $('case-results').innerHTML = '<li>running...</li>'
    const results = await runAllCases(design)
    $('case-results').innerHTML = results.map((r) => `<li class="${r.ok ? 'ok' : 'bad'}">${r.ok ? 'PASS' : 'FAIL'} ${esc(r.name)} ${esc(r.detail)}</li>`).join('')
    document.body.dataset.casesPassed = String(results.filter((r) => r.ok).length)
    document.body.dataset.casesTotal = String(results.length)
  }
  $('clear').onclick = async () => {
    await reset(true)
    renderFiles()
  }
  fillCases()
  if (fs.list().length) {
    // A reload: the documents, kept records and pending approvals are back from IndexedDB; keep them. The scripted model starts afresh.
    scripted = scriptedModel(withUsage(design.cases[0]!.data.model))
    buildApp()
    renderFiles()
    await renderSpend()
  } else await selectDesign(design.id)
  for (const p of await app.session.pending()) if ('summary' in p) showDecision(p)
  document.body.dataset.ready = 'true'
}

void main()
