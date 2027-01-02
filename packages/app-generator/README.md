# @buildaharness/app-generator

Writes a standalone TypeScript app from an **app design file** (`<id>.app.json`, schema and validator in `@buildaharness/flow-spec/design`).

The project it writes is ordinary code over the published libraries `@buildaharness/runtime` and `@buildaharness/app-node`: one short function per action, no flow interpreter at run time, a command line, the screen interface (`createApp(...).session`), settings and identity from the design, and tests that use a scripted model and the design's behaviour cases. Generation is one way: edit the project freely; the generator never overwrites it and never reads it again.

Try it with the example that ships in the package, in an empty folder:

```bash
npm install @buildaharness/app-generator
npx buildaharness-generate node_modules/@buildaharness/app-generator/examples/notes/design/note-check.app.json --out note-check
cd note-check && npm install && npm test
```

```ts
import { generateFromFile, writeProject } from '@buildaharness/app-generator'
const { files } = await generateFromFile('design/doc-triage.app.json')   // nothing is written yet
await writeProject(files, '../doc-triage')                               // a new or empty folder only
```

`generateProject(design, { cases })` is the same without the disk: it takes the parsed design and the case files and returns `{ path, content }[]`.

A design with `features` (switches, modes and budgets with a default, who may change them, what each needs and a caution) also gets `src/features.ts`, the commands `features list|on|off|set|reset`, a settings-screen listing (`app.features.settings()`) and a README section, from `parts.features`; actions may declare `needs_features`. See `docs/app-from-parts/README.md`, "Feature switches".

## Options

| | |
|---|---|
| `<design.json>` | The design. `cases` in it names a folder of behaviour cases (`@buildaharness/runtime/testkit` format), relative to the project: the design's folder, or its parent when the design sits in a folder called `design`. |
| `--out <folder>` | A folder that does not exist or is empty. There is no flag to write into anything else. |
| `--check` | Do everything but write; says whether the design can be generated. With `--out <existing project>` it also says whether each file that is yours (a `custom_actions` stub, `src/chat-hooks.ts`, a module of `app_modules`, `src/setting-hooks.ts`) is there. |
| `-h, --help`, `-v, --version` | The usage; the generator version. |

Exit code: 0 done, 1 refused (nothing was written), 2 the command line was not understood.

## What it writes

```
package.json  tsconfig.json  tsconfig.build.json  vitest.config.ts  .gitignore  README.md
design/<id>.app.json            a copy of the design: a record, never read back
cases/*.json                    the design's cases, as given
src/identity.ts settings.ts ports.ts model.ts app.ts render.ts cli.ts main.ts index.ts
src/judgements/<name>.ts        prompt, answer format (zod), what is kept
src/decisions/<name>.ts         the file mover; approvals.ts holds the approval kinds
src/actions/<name>.ts           one per action, straight-line code
test/cases.test.ts cli.test.ts app.test.ts
```

That is the project of a folder app. A design with more sections adds files: `src/features.ts` (`features`), `src/record-ops.ts` and `test/record-ops.test.ts`
(`record_ops`), a module stub for each `app_modules` entry a function calls, `src/settings.ts` rules and `src/layers.ts` (`config`), `src/texts.ts`
(`texts`), and for a chat assistant `src/loops.ts`, `memory.ts`, `plans.ts`, `goals.ts`, `turn.ts`, `commands.ts`, `chat.ts` and `chat-hooks.ts` (yours),
each with a test. The guide lists them: `docs/app-from-parts/README.md`, sections 4 and 5.

Every file that can carry a comment starts with one saying it is generated, by which generator version, from which design. `package.json` records the same under `generated`. The same design and generator version give the same bytes (no clock, no random, no machine paths).

## Actions you write

An action declared in `custom_actions` (name, description, `input`, `output`) gets a stub, `src/actions/<name>.ts`, that typechecks, is wired into the app and the command line, and fails with "is not written yet" until you write it. The generator writes only into a new or empty folder, so it never overwrites that file; `--check --out <project>` says whether it is present. A report file from kept answers needs no code: use the `parts.report_file` step (guide: "A report file").

## What it refuses

Always an error with the design path of the cause, never a stub, a silent drop or a partial project. The generator first runs the design validator (unknown parts, unwired inputs, type disagreements, unsupported node types, cycles, a secret in the design, a secret setting with a default, a file change with no approval or no undo, a judgement fed from outside a folder port, a folder port without a size limit, name collisions, a model call without a cap setting, ...). On top of that it refuses what this version has no reviewed code for:

- a hand-written step inside a flow (`app_steps`; declare a `custom_actions` action instead) and an extractor port (Word, PDF)
- model backends that need more than a key (`proxy`, `claude-cli`)
- two judgements keeping their answers in one record store; a decision staged by two actions
- a flow with more than one output node
- state keys or names that the generated code uses itself, or that would give two things the same name or file
- cases that do not parse, name an action the design does not have, answer a decision the design does not have, or hold something that looks like a secret
- an output folder that is not empty, or a file that would land outside it

A last guard scans everything it is about to write for secret-looking values.

## Supported design

Actions of `input`, `registered_node` (`parts.documents` `listDocuments`, `parts.judge_batch` `judgeBatch`, `parts.report_file` `writeReport`), `transform` (mapping) and `condition` (one if/else) nodes; decisions `parts.file_move` `move` and `undo` (and, in a chat, `rename`, write, shell and email decisions). Beyond folder apps the design has sections for features, settings and layers (`config`, with `config.rules` checked where a configuration is loaded), operations on a stored record (`record_ops`, `app_modules`, with their `cases` written as tests), custom actions with a function (`fn`, `effect`), and a chat assistant (`tools`, `loops`, `memory`, `plans`, `goals`, `turn`, `commands`, `chat_app`, `texts`). `plans` and `goals` are commands of a generated chat (`plan-add`, `plan-show`, `plan-approve`, `plan-decline`, `plan-done`, `goal-add`, `goal-list`, `goal-focus`, `goal-abandon`). All of it is in `docs/app-from-parts/README.md`; the validator holds the exact rules.

## Running a design without generating code

`@buildaharness/app-generator/reader` (`readDesign`) builds the app of a design by reading it: no code is written or run from the design. It is for a page that
runs designs written by people you do not trust, so it accepts only a short list (the document, judging and report steps, moving files with approval and undo,
`transform` and `condition`) and refuses everything else. The host supplies the files and a model client behind its own spending cap; the reader has no key and
no address. `test/reader.test.ts` runs the same cases through it that the generated app passes. It is one layer, not a sandbox: a page still has to hold the key
and limit the network itself.

## Examples

`examples/` ships in the package, each a design in `design/` with its `cases/`: `notes` (a folder app: the first design of the guide, with its `exports`), `meeting-minutes` (a chat over `texts` with 13 custom actions), `note-editor` (a chat over `texts`, 8 custom actions, 24 cases, nothing written by hand), `ticket-desk` (a chat that closes a ticket only after a yes; the one hand-written file is `chat-hooks.filled.txt`, 45 lines) and `reading-list` (a chat with `config.rules`, plans, goals and two `record_ops`; the one hand-written file is `rating.filled.txt`, 11 lines). A `*.filled.txt` file is what the test puts in the stub the generator writes, so that the example runs.

## Where the generated app differs from the hand-written reference app

Naming and layout only, except as listed. The tests (`test/behaviour.test.ts`) compare them on every case, on hostile names, on a file changed between staging and approval, on a stop in the middle of a run and on the spending cap.

- Names: dependencies are `docsFolder`, `judgedStore`, `moveMover` (reference: `folder`, `judged`, `mover`); the record type is `NeedsActionRecord` (reference: `Verdict`); the move action is `move` in `src/actions/move.ts` (reference: `plan-move.ts`); the log of moves is kept under `move:` (reference: `moves:`).
- The command line prints a kept record as `id: field value, field value` (reference: a sentence made for the document app), and an option's help is its input name unless the design gives a `description`.
- The `move` action also returns `skippedPaths`, because the design says it returns them; the reference leaves them out.
- The "nothing to move" sentence is built from the plan (`No judged document has needsAction true, ...`); the reference has its own wording.
- A kept record cuts every free-text field at 500 characters; the reference cuts `due` at 100.
- Progress label: `Judging needs action` (reference: `Reviewing`). Help texts come from the design as written.

## Release notes

**0.2.2** (generated projects ask for `runtime` ^0.5.3 and `app-node` ^0.3.2). In a generated chat app, saved reminders now reach the model one line each and marked as data, so text a web page or file put into a reminder is not read as an instruction.

**0.2.1** (generated projects ask for `runtime` ^0.5.2 and `app-node` ^0.3.1). **Security fix: upgrade from 0.2.0.**

- **A design file could put its own code into the generated project** through `decisions.<name>.to_folder` (it ran on `npm test`) and
  `texts.id_prefix`. Both are now written as data. If you generated a project with 0.2.0 from a design you did not write, read
  `src/case-target.ts`, `test/chat-approvals.test.ts` and `src/chat-approvals.ts` before running anything, or generate it again.
- **A yes now approves only what was shown.** In a generated chat app, `approve` checked the held action against the files as they were at
  the moment of the yes. It now uses the preview kept when the action was held: if that changed, nothing is done, the answer is
  `needs_approval` with the new preview, and a second yes carries it out. `HeldAnswer` and `ChatAnswer` have a new `changed` status, which code of your own over them has to handle.
- A browser-only chat app no longer gets a command-line test it cannot compile; `--target browser|both` without cases and a design of
  `record_ops` alone now typecheck.
- The design format refuses such `id_prefix` and `to_folder` values from the next `@buildaharness/flow-spec` release; this version writes them
  safely either way.
- Names the generated code cannot use (`constructor`, `toString`, ... anywhere; `fs`, `model`, `session`, `platform`, `chat` and the like
  for an action; `input`, `deps`, `ctx` and the like for a judgement; a port whose constant is `IDENTITY`) are refused with a message.

Projects already generated are not changed. To fix the yes in one, in `src/chat-approvals.ts` pass `chatPendingCodec({ formatVersion: 2 })` to
`fileStore`, and give `approvals.approve` the `fingerprint` of the record read from that store, not of `approvals.get`; or generate again.

Also: generated projects ask for `vitest` ^4.1.10 (was ^1.6.0) and override `vite` to ^7.3.5, which clears the `npm audit` findings
from the test runner (vite, esbuild, tinypool). The override is there because npm 10 stops a fresh install on `vite` 8. Their tests need Node 20.19 or later, or 22.12 or later. The `zod` 3 advisory remains until the libraries move.
Projects already generated are not changed: set `"vitest": "^4.1.12"` and `"overrides": { "vite": "^7.3.5" }` in
their `package.json`, delete `node_modules` and `package-lock.json`, and run `npm install`.

**0.2.0** (depends on `@buildaharness/flow-spec` ^1.3.0 and `runtime` ^0.5.0; generated projects ask for `runtime` ^0.5.0 and `app-node` ^0.3.0).
New: `record_ops` and `app_modules` (typed operations on a stored record, with declared `cases` written as tests), `custom_actions.<name>.fn`,
`config.rules` checked where a configuration is loaded, plan and goal commands in a generated chat app, and a `reading-list` example. Projects
already generated are not read or changed; moving one to the new libraries means following the runtime's breaking changes.

## Tests

`npm test` in this package. `test/fidelity.test.ts` generates the document app into a temporary folder, links the built libraries as `npm install` would, typechecks, builds, runs its own tests and runs the shared case runner against the reference app and the generated one; it does the same for the second design (`examples/notes`). `test/variants.test.ts` does it for designs that use the options the document app does not. The tests need the libraries built (`npm run build -w spec`, then `build:runtime` and `build:app-node`) and say so, skipping, when they are not.

## Record changes (`changes`)

A design with a `changes` section (one kind of record: `noun`, `fields`, `operations`, and two prompts, `system` and `reading`) also gets
`src/record-changes.ts` with its tests. `createRecordChanges({ memory, client })` holds the records and gives `ask(message, mode)` (modes
`auto`, `answer`, `suggest`, `change`), `accept(proposal)` and `undo(actionId)`. A batch is applied all or none. It is a module of the
generated project: no action or chat tool calls it yet, and exports refuse the section.

## Work plans (`work_plan`)

A design with a `work_plan` section (`noun`, two prompts `system` and `reading`, and optionally `working_days` and `holidays`) also gets
`src/work-plan.ts`: `createWorkPlan({ memory, client })` holds a tree of items with dependencies and gives `change(ops)`, `plan(today,
projectStart)` (numbers, dates, critical path, what can be started), `ask(message, mode)`, `accept`, `undo`, `exportMarkdown`,
`importMarkdown` and `exportCsv`. A batch that would make a circle is refused whole. Its test is written only for the default calendar. As
with `changes`, no action or chat tool calls the module yet, and exports refuse the section.

Left in the library, with no design section: the outline's keys and drag places (`outline_edit`), the timeline and graph geometry
(`timeline_layout`, `graph_layout`), which need screens a generated app does not have, and the text clipping and budget helpers of
`turn_context` and `redoRecorded`, which an app calls from its own code.

## Scheduled steps (`scheduled_steps`)

A design with a `scheduled_steps` section (`noun`, `steps`, and optionally `max_failures`, `keep_runs`, `max_run_minutes`) also gets
`src/scheduled-steps.ts`: `createJobs({ memory, client, steps, lock })` keeps the jobs a person makes and gives `save`, `setOn`, `tick`,
`runNow`, `runs`, `pauseAll`, `exportJobs` and `importJobs`. The host calls `tick` as often as it likes, and supplies page reading,
search, notifying and notes. Spending is capped by the `client` the host passes in; the module records no cost of its own, so it has no
per-run or per-day limit. Its test is written only when `notify` is offered. No action or chat tool calls the module, and exports refuse
the section.

Left in the library, with no design section: sending mail with approval (`mail_steps`, `unattended_allowance`, `editWaitingStep`,
`approvalCode`), which needs a mail connection that may send and a screen for the yes; `file_lock` and the Node liveness check, which are
passed in as `lock`; the schedule form fields (`recurrenceFields`), `createStagedMemory` outside this module and `runTickLoop`, which an
app calls from its own screens or process; and the mail send provider.
