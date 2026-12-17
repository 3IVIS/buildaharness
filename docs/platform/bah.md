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


## `bah measure`

`bah measure <project> [--runs n] [--max-cost usd] [--case name]` runs the project's cases with a **real model** instead of the scripted one, `n` times each (default 3, up to 20), and reports, for each case:

- how often the model's true/false decisions (every `true`/`false` in the records the app keeps) equal the ones the case recorded,
- how often what became of each item (written, already done, skipped) equals the recorded outcomes, with the first difference shown,
- how often the decisions equal the most common set across the runs,
- the number of model calls, and the cost the command reported.

Each rate carries a 95% interval (Wilson). With 3 runs the interval is wide (3 of 3 reads 44% to 100%); the report says so. Wording (free text) is not compared. The model is the `claude` command on this machine (`claude -p`, your own login, no key, no tools, run in a temporary folder), and the run stops at `--max-cost` (default 1 dollar) using the cost that command reports. With `--backend anthropic|openai|openrouter|deepseek` it uses that provider instead, with the key from `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY` or `DEEPSEEK_API_KEY` in your environment (never printed or written; the command says which variable is missing, never a value). Here the limit is checked **before every call** using the cost the provider reports or, failing that, the model's published price from a built-in table; a model whose price is not in the table is refused, because a limit that cannot be counted is not a limit (`--model` chooses one; at the time of writing the table has no price for the runtime's default OpenAI model `gpt-5-mini`, so name a priced model such as `gpt-4.1-mini`). These providers have been built and tested with fake clients only: no live run has been made, because that needs your key and a spend you have agreed.

First measurement (2026-12-18): the Support Triage template, 5 cases, 3 runs each, 15 runs, $0.019 reported: decisions and outcomes equal the recorded ones in every run. That is a small sample on easy cases, not a reliability figure for the app.
