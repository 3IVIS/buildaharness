# @buildaharness/app-exporter

Writes a framework export from an **app design file** (`<id>.app.json`): one flow per action, compiled for LangGraph, CrewAI, Microsoft Agent Framework or Mastra, plus the steps they call. A design that uses something an export cannot carry is refused with the reason and the design path, and nothing is written; use `@buildaharness/app-generator` for those. Refused: the chat sections (`tools`, `loops`, `memory`, `plans`, `goals`, `harness`, `turn`, `commands`, `chat_app`, `texts` and the rest whose parts no framework supports yet), `features`, `config` and the setting keys it needs, `record_ops` and an `app_modules` entry that no custom action's `fn` calls, mailbox and extractor ports (mail apps, Word and PDF readers), and chat and mail decisions.

A custom action that names a function (`custom_actions.<name>.fn`, a function of an `app_modules` module) is exported as one code step, and its module is copied to `host/modules/`. The command line reads the module from the project the design sits in (the folder above `design/`, or the design's own folder); as a library, pass `modules` (`{ "src/app/words.ts": source }`). The function runs as the step's `effect` says: the default, `irreversible`, is held for approval. A custom action without `fn`, a generated `body`, and a module no `fn` calls are refused. Lists of entries inside an answer entry and `parts.report_file` are exported; an object inside an answer entry is refused.

```
npm install @buildaharness/app-exporter
npx buildaharness-export note-check.app.json --runtime langgraph --out ../note-check-export
```

| Option | |
|---|---|
| `-r, --runtime <name>` | `langgraph`, `crewai`, `microsoft_agent_framework` or `mastra` |
| `-o, --out <dir>` | a new or empty folder; nothing is overwritten |
| `--only a,b` | export only these actions; the README of the export lists what is left out |
| `--check` | only check that the design can be exported |
| `--bundle` | also build `host/host.mjs` (needs a checkout of buildaharness) |

The same is available from code: `import { exportDesign } from '@buildaharness/app-exporter'`. The compiler and part catalogue are bundled in; the package depends on `@buildaharness/flow-spec` and `@buildaharness/runtime`.

## Release notes

**0.3.0** (same dependencies as 0.2.0). Some designs that 0.2.0 exported are now refused.

- **LangGraph and CrewAI:** two steps of one flow whose ids give the same name in the generated code (`a-b` and `a_b`, `1_x` and `2_x`)
  are refused. 0.2.0 wrote the export without a word, and in it the second step ran in place of the first. If you exported such a design
  with 0.2.0, rename one step and export again. Approval of a decision was not affected: it is in the apply flow, whose step ids are fixed.
- A design with a spending cap (`model.cap_setting`) now says in `warnings` (printed by the command line, and in `export.json`) that the
  export has no cap. 0.2.0 said so only in the README of the export. `--check` prints no warnings.
- A design without `model` is exported with the model `gpt-6-luna`. 0.2.0 wrote `gpt-5-mini`, which OpenAI shut down on 2026-12-11.

**0.2.0** (depends on `@buildaharness/flow-spec` ^1.3.0 and `runtime` ^0.5.0): a custom action with `fn` is exported as one code step and its app
module is copied; harness canvas nodes in a Python-target export call the node service. The description in `package.json` now names Mastra; it reaches npm with the next release.
