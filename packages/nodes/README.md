# @buildaharness/nodes

The contract, registry, manifest, flow builder and test kit for registered nodes. Not published (`private`). Shared nodes live
in their own package, in this folder.

```
spec < harness < runtime < nodes < aielia < chat-ui
```

Why a package and not a folder in `runtime`:

- A node uses the runtime's model client and storage and the harness's budgets and control state, so it sits above both.
  Inside `runtime` it could not be told apart from them, and nothing would stop the runtime from depending on a node.
- `runtime` is published for people who only run flows. They should not receive every node and its prompts.
- A package boundary is something lint can check (`scripts/eslint-layers.mjs`), and a package has its own version.
- The canvas and the compilers need the list of nodes without taking in the assistant. They may import `nodes`; they may
  not import `aielia`.

Why not inside `aielia`: flows and exported code must be able to use a node without the assistant.

What goes where:

- Here: nodes more than one product uses, and nodes that are a safety boundary.
- In `packages/aielia`, in the folder of the product that uses it: a node only that product needs. Same contract, so
  moving it here later is a move and not a rewrite.
- Not a node at all: pure helpers, data models, storage and screens.

Rules for code here: no `node:*` and no DOM imports (it runs in the browser bundle); platform services arrive as
arguments; nothing from `aielia` or `chat-ui`.

What it exports: `defineNode`, `NodeError`, `createRegistry`, `buildManifest`, `validateFlow`, `createNodeHost`, `flowBuilder`,
`runTraced`, `renderPrompt`, `resolveSettings`, `parts` and `buildPartsManifest`, the contract types, and `registry`, the nodes that
ship. That is one example node, `example.greet`; `manifest.json` describes it (`npm run gen:manifest -w packages/nodes`).
`@buildaharness/nodes/testkit` has `scriptedModel`, `fakePorts`, `runNode`, `record` and `replay`.

## In exported flows

A code node that declares support for a target is exported as a call to the node service
(`packages/node-service/README.md`), which runs it. A model node is exported only as a step of `map_nodes`, and only if
it says as data how its answer is read (`answer` in its declaration): the compilers generate the call and the check from
that, so the node's own code must do the same. A model node on its own is not exported yet.

## Part descriptions

`src/parts/` describes every shared part of `@buildaharness/runtime` (and its entry points) and `@buildaharness/app-node` as data
(`PartDescription`, `src/parts/types.ts`); `parts.json` is the manifest the canvas and a generator read
(`npm run gen:parts -w packages/nodes`). `test/parts.test.ts` fails when a shared export has no description, when a
description names an export, input, output field, status, error, heading or test that does not exist, or when
`parts.json` is stale. Support is `missing` for every framework until a test file that names the part runs it there. Today `parts.json` holds 296 parts
(290 code and 6 model parts; 234 from the runtime root, 42 from its `/mail`, `/web`, `/tool-server`, `/tool-args`, `/app` and testkit entry
points, 20 from app-node); four are `partial` in all four frameworks (`parts.documents`, `parts.file_move`, `parts.judge_batch`,
`parts.report_file`) and the rest are `missing`.
