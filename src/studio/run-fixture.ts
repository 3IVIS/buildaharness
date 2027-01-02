import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { createApprovals, memoryStore, type ActionKind } from '@buildaharness/runtime/approval'
import { createAppSession, type ActionSpec } from '@buildaharness/runtime/app'
import type { FsBackend } from '@buildaharness/runtime'
import type { AppManifest } from '@buildaharness/project'
import type { RunTemplate } from '../app-screen/run-controller'

// A small app of the same shape a generated browser entry gives: documents in /docs, an action that counts them, and an action that
// stages the removal of one, which the person approves or declines.
export const toyManifest = {
  id: 'toy',
  name: 'Toy',
  version: '1.0.0',
  actions: [{ name: 'count', description: '' }, { name: 'remove', description: '', decision: 'remove' }],
  settings: [
    { key: 'backend', type: 'enum', secret: false, role: 'model_backend', default: 'anthropic' },
    { key: 'capUsd', type: 'positive', secret: false, role: 'spend_cap', default: 1 },
    { key: 'apiKey', type: 'string', secret: true, role: 'model_key' },
  ],
  folders: [{ name: 'docs', setting: 'folder', extensions: ['.txt'], maxFileBytes: 100 }],
  model: { backends: ['anthropic'], backendSetting: 'backend', keySetting: 'apiKey', capSetting: 'capUsd' },
  capabilities: [],
  because: {},
  exportNeeds: [],
  unchecked: [],
  environments: {} as AppManifest['environments'],
  whereItRuns: 'Runs in your browser',
} as unknown as AppManifest

export function toy(seen: { keys: (string | undefined)[] }): RunTemplate {
  return {
    id: 'toy',
    title: 'Toy',
    manifest: toyManifest,
    lines: (action, result) => [`${action}: ${JSON.stringify(result)}`],
    async load() {
      return {
        async createBrowserApp(o) {
          seen.keys.push(o.apiKey)
          const fs = o.fs as FsBackend
          const remove: ActionKind<{ name: string }, { gone: string }> = {
            parse: (raw) => raw as { name: string },
            preview: async ({ name }) => ({ shown: { summary: `Remove ${name}`, reversible: false, warnings: ['the copy in this tab only'] }, basis: [name] }),
            apply: async ({ name }) => {
              await fs.removeFile(`/docs/${name}`)
              return { gone: name }
            },
          }
          const session = createAppSession({
            name: 'toy',
            approvals: createApprovals({ store: memoryStore(), kinds: { remove } }),
            actions: {
              count: { input: z.object({}), stop: 'none', takesMessages: false, run: async (_i, ctx) => {
                const names = await fs.readDir('/docs')
                ctx.progress({ kind: 'count', label: 'Counting', done: names.length, total: names.length })
                return { count: names.length }
              } },
              remove: { input: z.object({ name: z.string().default('a.txt') }), stop: 'none', takesMessages: false, run: (i: { name: string }, ctx) => ctx.stage('remove', i) },
            } satisfies Record<string, ActionSpec>,
          })
          return { app: { session, model: async () => ({ meter: { spentUsd: () => 0.25 } }) }, fs, folders: { docs: '/docs' } }
        },
      }
    },
  }
}


/** A valid design file for the toy template: the document app's (its manifest here is a toy, the design only has to read as a project). */
export function toyDesign(): Record<string, unknown> {
  return JSON.parse(readFileSync(join(process.cwd(), 'packages/doc-triage-reference/design/doc-triage.app.json'), 'utf8')) as Record<string, unknown>
}
