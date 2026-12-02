// The host of an export: the steps as a registry, the manifest the flows were compiled against, and the platform the steps stand on.
// Bundle it (README.md), then: node service.mjs run --registry host.mjs -- python <flow>.py
import { buildManifest, createRegistry } from '@buildaharness/nodes'
import { nodeFileFingerprint, nodeFsBackend } from '@buildaharness/app-node'
import { createExportApp } from './steps-lib.js'
import { STEPS, nodes } from './steps.js'

export const registry = createRegistry(nodes)
export const manifest = buildManifest(registry)

/** Folders come from the environment variables the README lists, records go under the data folder. Nothing is read until a step runs. */
export const ports = { app: createExportApp(STEPS, { fs: nodeFsBackend(), env: process.env, fingerprint: nodeFileFingerprint }) }
