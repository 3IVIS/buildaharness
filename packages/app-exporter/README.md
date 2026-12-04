# @buildaharness/app-exporter

Writes a framework export from an **app design file** (`<id>.app.json`): one flow per action, compiled for LangGraph, CrewAI, Microsoft Agent Framework or Mastra, plus the steps they call. A design that uses a section an export cannot carry (for example `tools`, `loops`, `memory`) is refused with the reason; use `@buildaharness/app-generator` for those.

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
