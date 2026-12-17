# bah: your project on your own machine

`bah` is the first slice of the local runtime (platform plan, Phase 2). It works on a **project**: a `.bah` file, or the same files unpacked in a folder (see [the project format](project-format.md)).

| Command | What it does |
|---|---|
| `bah inspect <project>` | What the project is, what it asks first, where it can run. Runs nothing. |
| `bah test <project>` | Runs the project's cases with a pretend model: no key, no network, nothing kept. The same code the Studio's "Run all cases" runs. |
| `bah run <project> [arguments]` | Runs the app itself as its own command line: real folders, the model key from the environment, approvals asked at the terminal. Its help, prompts and exit codes are the app's own. |
| `bah compare <before> <after>` | Runs the first project's cases against both versions and says which cases the change breaks or fixes. The model is scripted, so a difference is the app's, not chance; a real-model comparison needs repeats and is not this. Exit 1 when a case newly fails. |
| `bah pack <folder> [--out file.bah]` | One `.bah` file from a project folder. Never overwrites. |
| `bah unpack <file.bah> <folder>` | A project folder from a `.bah` file, into a new or empty folder. |
| `bah gateway --policy <file>` | A local gateway an existing agent asks before each tool call: policy, approval at this terminal, spending cap, audit. See [the gateway](gateway.md). |
| `bah doctor` | Whether this machine can run `bah`. Checks this machine only; a key is never shown. |

How `test` and `run` work: the generated app is written to a temporary folder, bundled with esbuild against the libraries `bah` was installed with, and run. The generated project is never installed and the temporary folder is removed afterwards.

**Keys.** `bah run` reads the provider key from the environment (`ANTHROPIC_API_KEY` and the like). A project never holds a key. There is no OS keychain integration yet.

**Not yet:** an installer and update manifest, the desktop shell, a hand-over from the browser, and `bah run` for chat apps. Nothing here is published; `@buildaharness/bah` is private until the owner decides names and licence.
