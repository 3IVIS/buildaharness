# @buildaharness/app-node

The Node.js half of the shared app parts. The parts that also run in a browser are in `@buildaharness/runtime`.

| Part | What it does | Failure |
|---|---|---|
| `appPaths(identity, home?)` | `{ dataDir, configFile }` under `~/.buildaharness/<legacy.dataDirName or id>` | none |
| `nodeFsBackend({ privateRoots? })` | `FsBackend`; paths under a private root (default `~/.buildaharness`) are written owner-only | a missing file reads as undefined |
| `jsonConfigStore<C>(path, { warn? })` | `ConfigStore<C>` in one JSON file: merge on save, atomic owner-only writes, saves queued | a corrupt file warns and reads as `{}` |
| `runShellCommand(command, cwd, { timeoutMs?, maxOutputBytes?, networkAllowlist?, env? })` | Runs an already approved command with a reduced environment (`env` names; default PATH, HOME, LANG) | a non-zero exit is a result; a spawn failure throws |
| `startNetworkContainment(allowlist)` | A loopback proxy that refuses other hosts; `getNetworkContainmentProxy` is the shared, cached one | not an OS sandbox: raw sockets bypass it |
| `excludeFromGit(workspaceRoot, dirs, { appName? })` | Adds folders to the repository's `info/exclude` | never rejects |
| `nodeResolver()` | `AddressResolver` over the system's DNS | rejects as `dns.lookup` does |

`AppIdentity`, `ConfigStore` and `defineSettings` (the settings table) are in `@buildaharness/runtime`. Aielia imports
all of these. A command-line base is not built yet. Framework exports: these parts are about the app, not a flow.

## Place in the stack

Above `runtime`, beside `nodes`. It may import `flow-spec`, `harness` and `runtime`, and Node's built-in modules.
`aielia` and `node-service` may import it. Browser code must not (`scripts/eslint-layers.mjs`).

## Development

```bash
npm run typecheck:app-node
npm run test:app-node
npm run build:app-node
```

The repository's root test run uses a browser-like environment, so a test file here starts with
`// @vitest-environment node`.
