#!/usr/bin/env node
/**
 * Which CI jobs a pull request needs. Prints `jobs=[...]` for $GITHUB_OUTPUT. It errs towards running: a push runs
 * everything, and so does any changed path this file does not know. The repo checks, the root tests and the docs-stats
 * job are not listed: they always run. `scripts/ci-affected.test.mjs` fails when a job in ci.yml is missing here.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, existsSync, appendFileSync } from 'node:fs'

/** What a job builds, tests or reads: a package directory under packages/, or `adapter`, `mastra` or `studio` (the root src/). */
export const JOBS = {
  'canvas-package': ['canvas'],
  'runtime-package': ['runtime'],
  'app-node-package': ['app-node'],
  'doc-triage-reference-package': ['doc-triage-reference'],
  'app-generator-package': ['app-generator', 'app-node', 'doc-triage-reference'],
  'bah-package': ['bah', 'app-generator', 'doc-triage-reference'],
  'project-package': ['project', 'app-generator', 'doc-triage-reference'],
  'app-exporter-package': ['app-exporter', 'app-node', 'compiler', 'node-service', 'nodes'],
  'react-package': ['react'],
  'memory-package': ['memory'],
  'nodes-package': ['nodes', 'node-service', 'app-node', 'app-generator', 'doc-triage-reference'],
  'harness-package': ['harness'],
  // aielia's tests read the proxy and the desktop app's files; chat-ui's read the desktop app's.
  'aielia-package': ['aielia', 'proxy', 'desktop'],
  'chat-ui-package': ['chat-ui', 'proxy', 'desktop'],
  'proxy-package': ['proxy'],
  'spec-package': [],
  'mastra-runner': ['mastra'],
  adapter: ['adapter', 'aielia', 'app-exporter', 'app-node', 'compiler', 'memory-service', 'node-service', 'nodes', 'runtime', 'harness', 'mastra'],
  exports: ['adapter', 'mastra', 'app-exporter', 'app-generator', 'app-node', 'compiler', 'doc-triage-reference', 'node-service'],
  'memory-service-package': ['memory-service'],
  'node-service-experience-postgres': ['adapter', 'node-service'],
  'memory-proxy': ['adapter', 'memory-service'],
  'service-mode-proof': ['adapter', 'mastra', 'app-node', 'compiler', 'node-service', 'nodes'],
  'harness-absent-proof': ['adapter', 'mastra', 'app-node', 'compiler', 'node-service', 'nodes'],
  'compose-build': ['studio', 'canvas', 'memory-service', 'node-service'],
}

export const ALL = Object.keys(JOBS)

/** The package directories whose lockfile entries differ, or undefined when anything else in the lockfile differs. */
export function lockfilePackages(before, after) {
  const changed = new Set()
  for (const top of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (top !== 'packages' && JSON.stringify(before[top]) !== JSON.stringify(after[top])) return undefined
  }
  for (const key of new Set([...Object.keys(before.packages ?? {}), ...Object.keys(after.packages ?? {})])) {
    if (JSON.stringify(before.packages?.[key]) === JSON.stringify(after.packages?.[key])) continue
    const own = /^packages\/([^/]+)(\/node_modules\/.*)?$/.exec(key)
    if (!own) return undefined
    changed.add(own[1])
  }
  return [...changed]
}

/** `dependents`: package directory to the package directories that depend on it. */
export function affectedJobs(files, { dependents, lockfile }) {
  const touched = new Set()
  for (const file of files) {
    const pkg = /^packages\/([^/]+)\//.exec(file)
    if (file === 'package-lock.json') {
      if (!lockfile) return ALL
      lockfile.forEach((p) => touched.add(p))
    } else if (file === 'docs/env-vars.md') touched.add('proxy')
    else if (file.startsWith('docs/app-from-parts')) touched.add('app-generator')
    else if (file.endsWith('.md') || file.startsWith('docs/')) continue
    else if (pkg) {
      if (!(pkg[1] in dependents)) return ALL
      touched.add(pkg[1])
    } else if (file.startsWith('clients/python/')) touched.add('memory')
    else if (file.startsWith('adapter/')) touched.add('adapter')
    else if (file.startsWith('mastra-runner/')) touched.add('mastra')
    else if (file.startsWith('src/')) touched.add('studio')
    else return ALL
  }
  const queue = [...touched]
  while (queue.length) {
    for (const d of dependents[queue.pop()] ?? []) if (!touched.has(d)) { touched.add(d); queue.push(d) }
  }
  return ALL.filter((job) => JOBS[job].some((need) => touched.has(need)))
}

export function readDependents(root = '.') {
  const dirs = readdirSync(`${root}/packages`).filter((d) => existsSync(`${root}/packages/${d}/package.json`))
  const manifest = (d) => JSON.parse(readFileSync(`${root}/packages/${d}/package.json`, 'utf8'))
  const byName = new Map(dirs.map((d) => [manifest(d).name, d]))
  const dependents = Object.fromEntries(dirs.map((d) => [d, []]))
  for (const d of dirs) {
    const m = manifest(d)
    for (const name of Object.keys({ ...m.dependencies, ...m.devDependencies, ...m.peerDependencies })) {
      if (byName.has(name)) dependents[byName.get(name)].push(d)
    }
  }
  return dependents
}

function main() {
  let jobs = ALL
  if (process.env.GITHUB_EVENT_NAME === 'pull_request') {
    // The checkout is the merge commit of the pull request, so its first parent is the base.
    const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    const files = git('diff', '--name-only', '--no-renames', 'HEAD^1', 'HEAD').split('\n').filter(Boolean)
    const lockfile = files.includes('package-lock.json')
      ? lockfilePackages(JSON.parse(git('show', 'HEAD^1:package-lock.json')), JSON.parse(git('show', 'HEAD:package-lock.json')))
      : []
    jobs = affectedJobs(files, { dependents: readDependents(), lockfile })
  }
  const line = `jobs=${JSON.stringify(jobs)}`
  console.log(line)
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`)
}

if (process.argv[1]?.endsWith('ci-affected.mjs')) main()
