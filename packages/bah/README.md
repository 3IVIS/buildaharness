# bah

Open, inspect and test a Build A Harness project on your own machine. Part of the local runtime (plan Phase 2); this is the first slice.

```
bah inspect <project>   what the project is, what it asks first, where it can run. Runs nothing.
bah pack <folder> [--out file.bah]   one .bah file from a project folder
bah unpack <file.bah> <folder>      a project folder from a .bah file (new or empty folder; nothing is overwritten)
bah compare <before> <after>   the first project's cases against both versions: which cases a change breaks or fixes (exact: the model is scripted)
bah measure <project> [--runs n] [--max-cost usd] [--case name] [--backend b] [--model id]   the cases with a real model, n times each: how often its decisions match the recorded ones and each other, with intervals and cost
bah update [--dry-run]   replace a standalone bah with the latest release (checked against its published sha256 first)
bah gateway mcp --policy <file> -- <server command>   the same gateway in front of an MCP server (stdio)
bah gateway --policy <file>   a local gateway an existing agent asks before each tool call (policy, approval, spending cap, audit); see docs/platform/gateway.md
bah test <project>      run the project's cases with a pretend model: no key, no network, nothing kept.
bah run <project> [app arguments]   run the app itself, as its own command line (real folders, key from the environment, approvals at the terminal).
```

A project is a `.bah` file or an unpacked project folder (see `@buildaharness/project`).

`bah test` writes the generated app to a temporary folder, bundles `src/browser-cases.ts` with esbuild (the libraries come from this install), and runs the cases with the same code the Studio's "Run all cases" runs. The generated project is not installed and the temporary folder is removed.

`bah run` bundles the generated command line (the node target) the same way and starts it with your arguments, so what you see is the app's own help, prompts and exit codes.

`bah doctor [no project]` checks this machine and never shows a key.

Not yet: the key from the OS keychain, `bah open`, the installer. See `plans/buildaharness_platform_plan.md`, section 15.
