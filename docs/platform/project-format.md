# The project format

A **project** is one application you can design, test, move and share. It is a folder, and the same folder packed as a single
`.bah` file. A project opens in the browser and in the installed package without any change: the files are the same, only the
place that runs them differs.

The code is `@buildaharness/project` (`packages/project`). The main entry works in a browser; reading and writing folders is in
`@buildaharness/project/node`.

## What is in a project

```
project.json          identity, format version, name, audience, where it runs, safety level, the root design
design/<id>.app.json  the design file: the application. Exactly one. It is the root of the project.
flows/<name>.flowspec FlowSpec flows the design uses (the canvas edits these). Optional.
cases/<name>.json     test cases in the test kit's case format. Optional.
assets/...            static files the app ships with: sample data, hand-written module bodies. Optional.
settings.json         non-secret settings. Optional.
history/...           a change log for undo and comparison. Optional.
```

The list is **closed**. A file anywhere else (`README.md`, `src/`, `.env`, a second design) is refused, not ignored, so nothing
travels inside a project unseen.

**project.json** (JSON Schema: `packages/project/project.schema.json`; unknown keys are refused):

| key | meaning |
|---|---|
| `format` | always `"bah-project"` |
| `formatVersion` | whole number, currently `1` |
| `id` | short name: lower-case letters, digits, dashes |
| `name` | the name a person sees |
| `description` | optional |
| `audience` | `"public"` (plain words) or `"developer"` (real names and values). Same content either way. |
| `environments` | where it is meant to run: `browser`, `local`, `remote` |
| `safetyLevel` | `ask_first`, `ask_big` (default) or `ask_risky` (see below) |
| `design` | path of the design file, `design/<id>.app.json` |

**The design is the root; flows are children.** The design file describes the application; a FlowSpec file describes one flow.
Each `flows/*.flowspec` is checked as a FlowSpec; the design is checked with the design validator of
`@buildaharness/flow-spec/design` against the part descriptions (`parts.json`). Without part descriptions only the design's shape
is checked, and the result carries a warning saying so. The design's `"cases": "cases/"` points at the project's `cases/` folder.

**settings.json** (JSON Schema: `settings.schema.json`) has a closed set of keys: `features` (feature values by id), `limits`
(`spendCapUsd`), `model` (a provider and a model **name**), and `values` (values for the design's own settings). It is checked
against the design: a feature or setting the design does not have is refused, and so is any setting the design marks `secret`.

## Secrets are never in a project

Enforced in the loader, not left to care:

- `settings.json` has no place for a key, and refuses a design's secret setting.
- Every text file in the project (including text assets, flows, cases and history) is scanned for a provider key in the formats the
  setup wizard checks (`sk-ant-`, `sk-or-`, `sk-` followed by a long run of key characters, using the runtime's own key-format
  check) and for the other token shapes the app generator already refuses to write (cloud access keys, code-host tokens, chat
  tokens, bearer tokens, private keys). A match refuses the whole project and names the file and the kind of secret, never the
  secret itself. Packing and writing a folder run the same check.
- The shapes are patterns of the key formats, not word lists.

Keys live in the environment's own storage: session memory or an opt-in on the device in the browser, the keychain or a config file
in the installed package.

## Versioned format and migration

`formatVersion` is the version of the files. Reading a project:

1. a version **newer** than the reader knows is refused with a plain message ("update to open it");
2. an **older** one is upgraded step by step through the migration registry (`PROJECT_FORMAT.steps`, where `steps[n]` turns the
   files of version n into the files of version n+1 and may touch any file; the registry sets the version);
3. nothing is ever loaded partly, and a failing or missing step refuses the project rather than guessing.

This follows the shared versioned-format part of the runtime (`defineFormat`), which also checks the current project file.
`migrateProject(files, format?)` is pure and does not change its input. Version 1 is the first version, so the registry is empty.

## The `.bah` file

A ZIP of the project's files (`project.json` first, fixed timestamps, so the same project packs to the same bytes). Read and
written with **fflate**, a small dependency-free library that runs in the browser.

A `.bah` is untrusted, so `unpackProject` is bounded and checks before it unpacks:

- the archive's table of contents must exist and agree with the entries (a truncated or doubled archive is refused);
- every entry name is checked first: no `..`, absolute path, backslash, odd characters, long or deep paths, repeated names (also
  apart from capital letters), or place a project does not have;
- an archive inside an archive is never opened (any `.bah` name is refused);
- sizes written in headers are not believed: bytes are counted as they come out and unpacking stops at the limit;
- default limits: 2000 files, 32 MB a file, 128 MB in all and for the archive, 8 MB of JSON, paths up to 200 characters and 8 folders
  deep. All can be lowered or raised by the caller.

## Safety levels

Three presets for the public. They set the defaults the design file already has places for; they add no mechanism.

| level | id | what it does |
|---|---|---|
| **Ask me first** | `ask_first` | The spending limit starts no higher than $0.25. Switches that apply a single change without asking are off. Approved messages are held at least 30 seconds, and a bulk change touches at most 20 messages. |
| **Ask for big things** (default) | `ask_big` | The design as it was made. If the app calls a model and has no spending limit, it gets one of $1. A switch a person set earlier goes back to the design's default. |
| **Ask only when it's risky** | `ask_risky` | Opt-in. The spending limit starts at $2 or more. The switches that apply a single change without asking are switched on, only where a person may switch them and everything they need is on already. Big or hard-to-undo things still ask. |

`applySafetyLevel(design, level)` is pure and returns the design with the spending default and the mail settings moved.
`planSafetyLevel(design, level, settings?)` also returns the `settings.json` values (the apply-without-asking switches, which the
validator requires to be off in the design itself) and a list of what changed, each with a plain sentence.
`describeSafetyLevel(level)` returns plain-language text for the public: no setting names or jargon.

The two safer levels never make anything less safe than the design as written: they only lower the spending default, add a limit
where there was none, switch things off, and lengthen or tighten mail holds. Only `ask_risky` moves the other way, and it carries
a list of risks that a screen must show before it is chosen. Where a level changes something is found by the structure of the
design (the spending setting `model.cap_setting` names, features referenced by `apply_without_asking`, decisions with `send_setting`
or `operation: "organise"`), never by matching words.

## Using it

```ts
import { readProject, packProject, unpackProject, projectFromDesign, applySafetyLevel } from '@buildaharness/project'
import { readProjectFolder, writeProjectFolder, openProjectFolder } from '@buildaharness/project/node'

const files = projectFromDesign(design, { cases })        // wrap an existing design file
const bah = packProject(files, { catalogue })              // { ok, bytes } or { ok: false, issues }
const back = unpackProject(bah.bytes)                      // files only: readProject checks them
const read = readProject(back.files, { catalogue })        // { ok, project, warnings } or { ok: false, issues }
```

Every problem comes back as `{ path, message }` issues, never as an exception.
