# @buildaharness/flow-spec

The schema of a Build A Harness flow (FlowSpec) and of an app design file, as Zod schemas and JSON Schema.

| Import | Contents |
|---|---|
| `@buildaharness/flow-spec` | the strict, published FlowSpec schema |
| `@buildaharness/flow-spec/editor` | the lenient schema the canvas and the runtime use |
| `@buildaharness/flow-spec/design` | the app design file and its validator |

The package also ships the JSON Schema of each: `schema.json` (FlowSpec) and `design.schema.json` (the app design file), and the
support matrix of node types and parts per framework (`support-matrix.ts`). `zod` is a peer dependency. Changes are listed in `CHANGELOG.md`.

```bash
npm install @buildaharness/flow-spec zod
```
