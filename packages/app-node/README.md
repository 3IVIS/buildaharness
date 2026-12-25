# @buildaharness/app-node

The Node.js half of the shared app parts. The parts that also run in a browser are in `@buildaharness/runtime`.

| Part | What it does | Failure |
|---|---|---|
| `appPaths(identity, home?)` | `{ dataDir, configFile }` under `~/.buildaharness/<legacy.dataDirName or id>` | none |
| `nodeFsBackend({ privateRoots? })` | `FsBackend`; paths under a private root (default `~/.buildaharness`) are written owner-only | a missing file reads as undefined |
| `jsonConfigStore<C>(path, { warn? })` | `ConfigStore<C>` in one JSON file: merge on save, atomic owner-only writes, saves queued | a corrupt file warns and reads as `{}` |
| `fileSettingsStore(path, { warn? })` | `SettingsStore` (`getSetting`/`setSetting`) in one JSON file: owner-only (0600), temp file and rename, writes queued; `undefined` removes a key. For spending totals, activity logs, job markers | a file that is not a JSON object warns and reads as empty |
| `runShellCommand(command, cwd, { timeoutMs?, maxOutputBytes?, networkAllowlist?, env? })` | Runs an already approved command with a reduced environment (`env` names; default PATH, HOME, LANG) | a non-zero exit is a result; a spawn failure throws |
| `startNetworkContainment(allowlist)` | A loopback proxy that refuses other hosts; `getNetworkContainmentProxy` is the shared, cached one | not an OS sandbox: raw sockets bypass it |
| `nodeFileFingerprint(path)` | A SHA-256 of a file's content (for change checks), `undefined` when it cannot be read | none |
| `fileConsentStore(path)` | The runtime's `ConsentStore` in one JSON file: `{ version, acceptedAt }` | a missing or unreadable file reads as none |
| `createNodeProcessRunner()`, `createNodeToolGateHost()` | The runtime's `ProcessRunner` (spawn with piped output) and `ToolGateHost` (an ephemeral loopback socket, one reply line per request) for the claude-cli client | none |
| `replaceBinary(execPath, newFile)`, `cleanupStaleUpdateFiles()`, `createNodeUpdateFiles()`, `createFileUpdateCache(dataDir)` | The Node side of the runtime's `self_update`: swap the running binary (a rename on Unix, the old one moved aside on Windows with rollback), remove leftovers, hash and write files, keep the throttle cache in `update-check.json` | a failed second rename on Windows rolls back |
| `excludeFromGit(workspaceRoot, dirs, { appName? })` | Adds folders to the repository's `info/exclude` | never rejects |
| `nodeResolver()` | `AddressResolver` over the system's DNS | rejects as `dns.lookup` does |

`AppIdentity`, `ConfigStore` and `defineSettings` (the settings table) are in `@buildaharness/runtime`. Aielia imports
all of these. Framework exports: these parts are about the app, not a flow.

## Command-line base

| Part | What it does | Failure |
|---|---|---|
| `createCliHost({ identity, commands?, input?, output?, nonInteractive?, env?, prompt? })` | `print`, `write`, `confirm`, `yesNo`, `ask`, `select`, `serve(handle)`, `help`, `onInterrupt`, `close`. `serve` runs registered commands and passes other lines to `handle`, one at a time, until input closes or `exit`/`quit` | `require-tty` without a terminal throws `StartupError` |
| `createPrompter({ source, say, decline?, isYes?, pendingAtClose? })` | The prompts alone, over a readline interface | no answer is "no": closed or broken input, a second question while one waits. `select` gives the last option |
| `createLineQueue(handle, onError)` | One line at a time, in order | a throw goes to `onError`; later lines still run |
| `resolveNonInteractiveMode(env, variable)` | `decline` or `require-tty`; the host reads `<envPrefix>_NON_INTERACTIVE_APPROVAL` | another value warns and counts as unset |
| `stripTerminalControls`, `oneLine`, `indentBlock` | Make untrusted text safe to show. The host's `print` and `write` filter already | none |
| `parseCommandLine(argv, spec)`, `commandLineHelp(spec)` | `app [command] [options] words`, with `--help` and `--version` | an unknown option is `{ kind: 'error' }` |
| `CommandSpec`, `commandKey`, `formatCommandHelp`, `isQuitCommand` | A slash-command list and its help text | none |
| `runJob(host, job)`, `formatJobEvent` | Shows a runtime job; Ctrl+C stops softly, twice hard | a failed job prints its message |
| `reviewApproval(host, approvals, id)`, `formatPending`, `formatApproveResult` | Shows a staged action as it is now and applies it on a yes to that preview | no: rejected. No answer: left pending. Changed: shown and asked again |
| `runAppJob(host, job)`, `reviewDecision(host, session, decision)`, `formatDecision`, `formatDecisionResult`, `formatAppEvent` | The same for a runtime app session: `runAppJob` prints progress of an `AppJob` and returns `{ outcome, decisions }`; `reviewDecision` shows a `Decision`, lets the person leave items out, and resolves it only on a yes | no or no answer: declined. Changed: the new decision is shown, up to three times. Names are shown as the parts gave them (already escaped) |

Without `decline`, piped input can answer a prompt that is already waiting (lines read earlier stay commands, never
answers). A script that must never approve sets the mode to `decline`.

`examples/notes-app.ts` is a whole app on these (`src/example-app.test.ts` drives it). There is no `runSession` yet: it
needs the runtime's app-to-screen interface.

## Place in the stack

Above `runtime`, beside `nodes`. It may import `flow-spec`, `harness` and `runtime`, and Node's built-in modules.
`aielia` and `node-service` may import it. Browser code must not (`scripts/eslint-layers.mjs`).

## Release notes

**0.3.1** (depends on `@buildaharness/runtime` ^0.5.1): adds `nodeProcessAlive` and `createTextFile` on the file backend; the terminal text functions now come from the runtime and are re-exported.

**0.3.0**: no source change; depends on `@buildaharness/runtime` ^0.5.0 (see its release notes for the breaking changes), so move both together.

## Development

```bash
npm run typecheck:app-node
npm run test:app-node
npm run build:app-node
```

The repository's root test run uses a browser-like environment, so a test file here starts with
`// @vitest-environment node`.
