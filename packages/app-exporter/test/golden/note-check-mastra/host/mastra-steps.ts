// The code steps of a Mastra export, imported by the flows (mastra/*.mjs) instead of called over HTTP. Bundle it (README.md) to host/mastra-steps.mjs.
import { createNodeHost, createRegistry } from '@buildaharness/nodes'
import { nodeFileFingerprint, nodeFsBackend } from '@buildaharness/app-node'
import { createExportApp } from './steps-lib.js'
import { STEPS, nodes } from './steps.js'

const registry = createRegistry(nodes)
const ports = { app: createExportApp(STEPS, { fs: nodeFsBackend(), env: process.env, fingerprint: nodeFileFingerprint }) }
// Approval is the host's: a flow suspends before a step that needs it and runs the step only when resumed with { approved: true }, which arrives here as `approved`.
const step = (nodeId: string) => (input: object, context: { config?: object; approved?: boolean } = {}) =>
  createNodeHost(registry, { ports, approve: async () => context.approved === true }).run({ nodeId, version: 1, input: input as Record<string, unknown>, config: (context.config ?? {}) as Record<string, unknown>, signal: new AbortController().signal, emit: () => {} })

export const note_check_keep_or_drop_record = step("note-check.keep_or_drop.record")
export const note_check_keep_or_drop_report = step("note-check.keep_or_drop.report")
export const note_check_keep_or_drop_select = step("note-check.keep_or_drop.select")
export const note_check_notes_list = step("note-check.notes.list")
