/**
 * The dependency direction between packages, enforced by lint:
 *
 *   spec < harness < runtime < nodes < aielia < chat-ui
 *
 * `app-node` sits above `runtime`, beside `nodes`: the Node-only half of the shared app parts.
 *
 * `LAYERS` says, for every part of the repository, which other parts it may import. A lower layer never imports a higher
 * one. eslint.config.mjs applies the rule below; scripts/eslint-layers.test.mjs checks that the package.json files agree
 * and that a new package cannot appear without a place here.
 */
import { isBuiltin } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

// Not new URL('..', import.meta.url): the root vitest run uses jsdom, whose URL global node:fs rejects.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

export const LAYERS = {
  // The stack, lowest first.
  spec: { name: '@buildaharness/flow-spec', mayImport: [] },
  'packages/harness': { name: '@buildaharness/harness', mayImport: ['spec'], shared: true },
  'packages/runtime': { name: '@buildaharness/runtime', mayImport: ['spec', 'packages/harness'], shared: true },
  'packages/nodes': { name: '@buildaharness/nodes', mayImport: ['spec', 'packages/harness', 'packages/runtime'], shared: true },
  // Node only (not `shared`, so it may import Node built-ins). Browser code must not import it.
  'packages/app-node': { name: '@buildaharness/app-node', mayImport: ['spec', 'packages/harness', 'packages/runtime'] },
  'packages/aielia': {
    name: '@buildaharness/aielia',
    mayImport: ['spec', 'packages/harness', 'packages/runtime', 'packages/nodes', 'packages/app-node', 'packages/memory'],
  },
  'packages/chat-ui': {
    name: '@buildaharness/chat-ui',
    mayImport: ['spec', 'packages/harness', 'packages/runtime', 'packages/nodes', 'packages/aielia', 'packages/memory'],
  },
  // Beside the stack. Nothing in the stack imports these.
  'packages/node-service': {
    name: '@buildaharness/node-service',
    mayImport: ['spec', 'packages/harness', 'packages/runtime', 'packages/nodes', 'packages/app-node'],
  },
  // The /memory/* REST service over the shared fact-memory parts (the TypeScript replacement for the Python memory router). It reads
  // the memory contract (spec) and the parts (runtime); nothing imports it.
  'packages/memory-service': {
    name: '@buildaharness/memory-service',
    mayImport: ['spec', 'packages/runtime'],
  },
  // Memory for agents. It depends on nothing else here and nothing imports it yet. Not `shared`: its SQLite store is Node only, and
  // its own test keeps every other source file free of Node imports.
  'packages/memory': { name: '@buildaharness/memory', mayImport: [] },
  // A hand-written app on the shared parts, the target the generator's output is compared with. It uses only the libraries'
  // published entry points; nothing imports it.
  'packages/doc-triage-reference': {
    name: '@buildaharness/doc-triage-reference',
    mayImport: ['spec', 'packages/harness', 'packages/runtime', 'packages/app-node'],
  },
  // Writes a standalone app from an app design file. It reads the design format (spec), the part descriptions (nodes) and the
  // test kit's case format (runtime); its tests also build the reference app and compare it with the generated one. Nothing
  // imports it, and what it writes depends only on the published libraries.
  'packages/app-generator': {
    name: '@buildaharness/app-generator',
    mayImport: ['spec', 'packages/harness', 'packages/runtime', 'packages/nodes', 'packages/app-node', 'packages/doc-triage-reference'],
  },
  // The portable project (platform plan 5.1): a versioned folder, also one .bah file. It reads the design format (spec), the test kit's
  // case format and the versioned-format part (runtime) and the part descriptions (nodes). Shared with the browser: the folder IO is in
  // packages/project/node, outside src, so only that entry may import Node built-ins. Nothing imports it yet. Its tests (only) generate
  // the example apps from wrapped designs, so they import the generator.
  // The local runtime command (platform plan section 15): opens, inspects, tests and runs a project on this machine. It reads the project
  // Node only. It generates the app (app-generator), runs it against the libraries it was installed with (runtime, nodes, app-node). Nothing imports it.
  'packages/bah': { name: '@buildaharness/bah', mayImport: ['spec', 'packages/runtime', 'packages/nodes', 'packages/project', 'packages/app-generator', 'packages/app-node'] },
  'packages/project': { name: '@buildaharness/project', mayImport: ['spec', 'packages/runtime', 'packages/nodes', 'packages/app-generator'], shared: true },
  // Proofs by construction (step G): each test runs one area of an Aielia app twice, once through its hand-written code and once
  // through a project generated from a design, and compares them. Test-only, so it may import both sides. Nothing imports it.
  'packages/proofs': {
    name: null,
    mayImport: ['spec', 'packages/harness', 'packages/runtime', 'packages/nodes', 'packages/app-node', 'packages/aielia', 'packages/app-generator'],
  },
  // Writes framework exports from an app design file: lowers each action's flow to node types the compilers handle, then compiles it. It
  // reads the design format (spec), the part descriptions and node contract (nodes), the parts the steps call (runtime) and the compilers.
  // Its bundled host also imports app-node, which only the export's own build resolves. Nothing imports it.
  'packages/app-exporter': {
    name: '@buildaharness/app-exporter',
    mayImport: ['spec', 'packages/harness', 'packages/runtime', 'packages/nodes', 'packages/app-node', 'packages/compiler'],
  },
  'packages/react': { name: '@buildaharness/react', mayImport: ['spec', 'packages/harness', 'packages/runtime'] },
  'packages/canvas': { name: '@buildaharness/canvas', mayImport: ['spec', 'packages/nodes'] },
  'packages/compiler': { name: '@buildaharness/compiler', mayImport: ['spec', 'packages/nodes'] },
  // The proxy takes the runtime's safe web access and nothing else of it (it has to stay small enough for a Worker).
  'packages/proxy': { name: '@buildaharness/proxy', mayImport: ['packages/runtime'], only: ['@buildaharness/runtime/web'] },
  'packages/desktop': { name: '@buildaharness/desktop', mayImport: [] },
  // The Studio shell (platform plan section 6): runs a template in the tab on the browser ports of the runtime. It reads the design
  // format (spec), the libraries it runs (harness, runtime), the part descriptions and capabilities (nodes) and the project (project).
  // The canvas app imports it; it imports nothing of the canvas.
  // The screen an app is used through, and its run logic. It knows no Studio: the Studio and the shared-app page import it.
  'src/app-screen': { name: null, mayImport: ['spec', 'packages/harness', 'packages/runtime', 'packages/nodes', 'packages/project', 'packages/app-generator'] },
  'src/studio': { name: null, mayImport: ['spec', 'packages/harness', 'packages/runtime', 'packages/nodes', 'packages/project', 'packages/app-generator', 'src/app-screen'] },
  // The canvas app at the repository root.
  src: { name: null, mayImport: ['spec', 'packages/nodes', 'src/studio', 'src/app-screen'] },
}

const SCOPE = '@buildaharness/'
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/

const toPosix = (path) => path.split(sep).join('/')
const unitOfPath = (path) => Object.keys(LAYERS).find((unit) => path === unit || path.startsWith(`${unit}/`))
const unitOfPackage = (specifier) =>
  Object.keys(LAYERS).find((unit) => {
    const { name } = LAYERS[unit]
    return name !== null && (specifier === name || specifier.startsWith(`${name}/`))
  })

/** What is wrong with `file` (relative to the repository root) importing `specifier`, or null. */
export function importProblem(file, specifier) {
  const from = unitOfPath(file)
  if (!from) return null

  // Shared code runs in the browser bundle, so its sources take platform services as arguments instead of importing them.
  if (LAYERS[from].shared && file.startsWith(`${from}/src/`) && !TEST_FILE.test(file) && isBuiltin(specifier)) {
    return `${from} is shared with the browser and must not import "${specifier}"; take the platform service as an argument.`
  }

  let to
  if (specifier.startsWith('.')) {
    to = unitOfPath(toPosix(relative(ROOT, resolve(ROOT, dirname(file), specifier))))
  } else if (specifier.startsWith(SCOPE)) {
    to = unitOfPackage(specifier)
    if (!to) return `"${specifier}" has no place in the dependency direction; add it to scripts/eslint-layers.mjs.`
  }
  if (!to || to === from) return null
  const { mayImport, only } = LAYERS[from]
  if (mayImport.includes(to)) {
    if (!only || TEST_FILE.test(file) || only.includes(specifier)) return null
    return `${from} may import only ${only.join(', ')} from outside itself, not "${specifier}" (scripts/eslint-layers.mjs).`
  }
  return `${from} must not import ${to} ("${specifier}"): dependencies point one way (scripts/eslint-layers.mjs).`
}

const literal = (node) => {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value
  if (node?.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked
  return null
}

const rule = {
  meta: { type: 'problem', schema: [] },
  create(context) {
    const file = toPosix(relative(ROOT, context.filename))
    const check = (source) => {
      const specifier = literal(source)
      if (specifier === null) return
      const message = importProblem(file, specifier)
      if (message) context.report({ node: source, message })
    }
    return {
      ImportDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
      // `type X = import('...').X`
      // `source` is the parser's current name for it; the older `argument` is deprecated.
      TSImportType: (node) => check(node.source ?? node.argument?.literal),
      TSExternalModuleReference: (node) => check(node.expression),
      "CallExpression[callee.name='require']": (node) => check(node.arguments[0]),
    }
  },
}

export default { rules: { direction: rule } }
