# @buildaharness/node-service

Runs registered **code** nodes for exported flows (LangGraph, CrewAI, Mastra, Microsoft Agent Framework). The nodes are
written once, in TypeScript; the exported code calls this service. Not published.

```bash
npm run build -w packages/nodes && npm run build -w packages/node-service

# one machine: starts the service, then your command, then stops both
PYTHONPATH=packages/node-service/python node packages/node-service/dist/service.mjs run -- python my_flow.py

# or on its own, e.g. beside a container
NODE_SERVICE_SECRET=<at least 16 characters> node packages/node-service/dist/service.mjs serve --port 4100
```

The exported code reads `NODE_SERVICE_URL` and `NODE_SERVICE_SECRET` (`run` sets both, with a new secret each time).
Python exports also need `python/buildaharness_nodes.py` importable. `--registry file.mjs` serves a module's `registry`
instead of the nodes that ship, with the module's `ports` if it has them (what its nodes need beyond storage, clock and
http, such as a mailbox); compile such a flow with that registry's manifest (`node_manifest` in a compiler
request).

## Harness canvas nodes

`/v1/harness/*` runs the thirteen harness canvas nodes and the action gate on a per-run state the service keeps in files
(`--data`/runs), with a file-backed experience store. Contract: `docs/node-service-harness-api.md`. `--probe-tools` looks
tools up on PATH; `NODE_SERVICE_MODEL_URL` (+ `NODE_SERVICE_MODEL_KEY`) gives `update_world_model` a model for
`infer_beliefs`. Docker: `Dockerfile.node-service`, compose service `node-service` (in a plain `docker compose up`).

## Rules

- Listens on loopback unless `--host` and `--allow-remote` say otherwise (a private container network, no published
  port).
- Every request needs the secret. A request names a node and version from the registry; it cannot carry code or a
  function name. Unknown fields, bodies over 1 MB and model nodes are refused.
- Node storage and approvals are files under `--data` (default `.buildaharness-nodes`).
- If a step cannot run (no service, refusal, error, approval wanted) the flow fails. Nothing falls back.

## Approval

A node that requires approval fails the flow the first time and records what is waiting:

```bash
node packages/node-service/dist/service.mjs approvals          # what is waiting, with its input
node packages/node-service/dist/service.mjs approve <id>       # or deny <id>
BUILDAHARNESS_RUN_ID=<id from the error> ... python my_flow.py  # run again
```

An approval is for one run, step, node version, input and settings, and is used up by one run of the node. It is given
only from the command line, never over the network. Running a flow again runs its earlier steps again; the framework's
own resume rules apply to them.

## map_nodes

A `map_nodes` step is exported as a loop that runs one item at a time (whatever `concurrency` says). Code steps are
calls to this service. Model steps are generated code, built from the node's `answer` declaration (which prompt and
input are sent, how the JSON answer is read, `maxTokens`) with the compiler's `model_defaults.model` and temperature 0;
a model node without `answer`, with a config, or with a schema the generated check cannot read is refused. As in the
runtime, a step that fails leaves its item as an error and the loop goes on. A service that cannot be reached, an
unreadable answer from it or a step waiting for approval fails the whole flow.

A small batch review runs this way in all four frameworks (`src/review-example/`,
`adapter/tests/test_export_review_example.py`).

## What an export needs

`input_map` values are `$.state.…` paths, and `output_map` names keys declared in `state_schema.properties`. The node
must declare support for the target. A CrewAI harness flow that also uses `fn_ref` transforms cannot hold one.
