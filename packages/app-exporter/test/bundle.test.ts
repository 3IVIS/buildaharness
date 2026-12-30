// @vitest-environment node
// `--bundle`: the host is built with esbuild and the node service is copied in; the bundled host runs under the real node service, which
// takes a step from the registry, gives it the app port, and holds the apply step for the operator.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { bundleHost, bundleMastraSteps, writeExport } from '../src/index.js'
import { docTriage, exportDesign, notes } from './designs.js'

const here = dirname(fileURLToPath(import.meta.url))
const built = existsSync(join(here, '../../node-service/dist/service.mjs')) && existsSync(join(here, '../../app-node/dist/index.js'))
const scratch = mkdtempSync(join(tmpdir(), 'bah-bundle-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

describe.skipIf(!built)('a bundled export', () => {
  const out = join(scratch, 'export')
  const folder = join(scratch, 'docs')

  it('writes the host, the node service and its Python client', async () => {
    const r = exportDesign(docTriage(), { runtime: 'langgraph' })
    await writeExport(r.files, out)
    const bundled = await bundleHost(out)
    expect(bundled).toEqual({ host: 'host/host.mjs', service: 'service/service.mjs', client: 'service/python/buildaharness_nodes.py' })
    for (const f of Object.values(bundled)) expect(existsSync(join(out, f)), f).toBe(true)
    // beside it, the client of flows compiled with harnessNodes 'service'
    expect(existsSync(join(out, 'service/python/buildaharness_harness_client.py'))).toBe(true)
  })

  it('has a registry and a manifest equal to the one the flows were compiled against', async () => {
    const host = (await import(pathToFileURL(join(out, 'host/host.mjs')).href)) as { registry: { list(): { ref: string }[] }; manifest: unknown; ports: { app: unknown } }
    expect(host.registry.list().map((n) => n.ref)).toEqual([
      'doc-triage.docs.list@1',
      'doc-triage.move.apply@1',
      'doc-triage.move.plan@1',
      'doc-triage.needs_action.judge@1',
      'doc-triage.needs_action.record@1',
      'doc-triage.needs_action.report@1',
      'doc-triage.needs_action.select@1',
      'doc-triage.undo.apply@1',
      'doc-triage.undo.plan@1',
    ])
    expect(JSON.parse(JSON.stringify(host.manifest))).toEqual(JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8')))
    expect(host.ports.app).toBeDefined()
  })

  it('runs under the real node service: a step lists the real folder, and the apply step waits for the operator', () => {
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'a.txt'), 'Pay by Friday.')
    const script = `
      const call = async (node, input) => {
        const r = await fetch(process.env.NODE_SERVICE_URL + '/v1/run', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.NODE_SERVICE_SECRET },
          body: JSON.stringify({ protocol: 1, node, version: 1, input, config: {}, run_id: 'r1', step: 's1' }) })
        return r.json()
      }
      const listed = await call('doc-triage.docs.list', {})
      const applied = await call('doc-triage.move.apply', { pendingId: 'p', fingerprint: 'f' })
      console.log('RESULT ' + JSON.stringify({ listed, applied }))`
    const r = spawnSync('node', [join(out, 'service/service.mjs'), 'run', '--registry', join(out, 'host/host.mjs'), '--data', join(scratch, 'data'), '--', 'node', '--input-type=module', '-e', script], {
      encoding: 'utf8',
      env: { ...process.env, DOCTRIAGE_FOLDER: folder, DOCTRIAGE_DATA_DIR: join(scratch, 'records') },
    })
    expect(r.status, r.stderr).toBe(0)
    const { listed, applied } = JSON.parse(r.stdout.split('\n').find((l) => l.startsWith('RESULT '))!.slice(7))
    expect(listed.status).toBe('ok')
    expect(listed.output.documents.map((d: { id: string }) => d.id)).toEqual(['a.txt'])
    expect(applied.status).toBe('approval_required')
  })
})

describe.skipIf(!built)('a bundled Mastra steps module', () => {
  it('carries the zod of the checkout, not the zod 3 a Mastra export installs beside it', async () => {
    const out = join(scratch, 'mastra')
    await writeExport(exportDesign(notes(), { runtime: 'mastra' }).files, out)
    // stands for what `npm install` puts there: a zod the steps were not written for
    const other = join(out, 'node_modules/zod')
    mkdirSync(other, { recursive: true })
    writeFileSync(join(other, 'package.json'), JSON.stringify({ name: 'zod', version: '3.0.0', type: 'module', main: 'index.js' }))
    writeFileSync(join(other, 'index.js'), "throw new Error('the export folder zod was bundled')\nexport const z = {}\n")
    await bundleMastraSteps(out)
    expect(readFileSync(join(out, 'host/mastra-steps.mjs'), 'utf8')).not.toContain('the export folder zod was bundled')
    await import(pathToFileURL(join(out, 'host/mastra-steps.mjs')).href)
  })
})
