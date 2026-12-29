# @buildaharness/compiler (private)

Compiles a FlowSpec to framework code, in TypeScript. The API uses it for all four frameworks:
`adapter/compiler.py` runs the bundled command line (`dist/buildaharness-compile.mjs`, rebuilt with
`npm run bundle`). Validation, the capability check and prompt resolution still happen in the API.

Entry points: `compileSpec(spec, runtime)` (validate, check capabilities, compile) and the command
`buildaharness-compile`, which reads `{"spec", "runtime"}` on stdin and writes one JSON reply. `validateSpec` is the
port of `adapter/validate.py`, which the API still uses. The API asks for `codegen_only`, and `{"batch": [...]}`
compiles many specs in one process. The request may also carry `node_manifest` and `code_nodes` (registered nodes, see below) and
`harness_nodes`. The reply is `{ok, runtime, code, warnings}`. Warnings name a capability the target has only `partial`ly, a
`map_nodes` step that the export runs one item at a time, and a `control_state` node in Mastra (no harness there: the flow stops
only when its own state holds `control_state: 'BLOCKED'`).

| Framework | TypeScript |
|---|---|
| Mastra | `src/mastra.ts` (`compileMastra`) |
| LangGraph | `src/langgraph.ts` (`compileLangGraph`) |
| CrewAI | `src/crewai.ts` (`compileCrewAI`) |
| Microsoft Agent Framework | `src/maf.ts` (`compileMaf`; plugin tool bodies are an argument) |

Every compiler first runs `checkShape` and `prepareForCodegen` (`codegen-guard.ts`, the twin of
`adapter/codegen_guard.py`, which the API's validator uses): flow values are written into code that gets executed.
Where a value stands outside a quoted literal (comment, docstring, number, name) the compiler checks it again with
`emit.ts`; `fuzz-injection.test.ts` (`FUZZ_FULL=1` for every text) tests both layers, with `fuzz-flows.ts` as input.

`*.golden.test.ts` requires the output to equal the golden files for every flow in `flows/` and
`packages/compiler/fixtures/flows/`. `UPDATE_GOLDENS=1 pytest adapter/tests/test_export_golden.py` rewrites them.

Differences from the Python compilers this replaced (deleted 2026-11-29), kept on purpose:

- Input the compiler cannot read (a node without a string `id` and `type`, a non-object where one belongs) raises
  `SpecError`. Python raised an arbitrary error for most of these and accepted a few, such as a numeric node id.
- A whole-number float such as `1.0` prints as `1`; JSON numbers carry no such distinction here. Very small or very
  large numbers may be spelled differently (`1e-05` / `0.00001`).
- Object keys that look like integers (`"1"`) are visited first, as JavaScript orders them.
- Characters added to Unicode after Python 3.12's version may be written literally where Python escaped them.

## Faults of the old compilers fixed since

Each changes generated code, and the golden files with it.

- A model call with `fail_branch` produced Python that did not parse (LangGraph, Microsoft Agent Framework).
- A text over several lines was indented inside its string, so the model received other text than written (LangGraph,
  Microsoft Agent Framework). Such a text is now written on one line, escaped.
- A state field or output key that is not a Python name (`my-field`, `class`) produced a class that did not parse
  (LangGraph). Such a state type is now declared with `TypedDict(...)`.
- Conditions were translated by search and replace, so `!`, `not`, `contains`, `true` and `false` came out wrong or
  not at all, and text inside quotes was rewritten (all four). They are now parsed once (`expression.ts`) and written
  per language. A path on its own with neither `op` nor `value` is true when the value is.
- `tool_invoke` mappings passed `$.` paths as literal text or were ignored, and tool stubs always took `query`
  (LangGraph, Mastra, Microsoft).
- LangGraph: `conditional` edges never ran; a subgraph's `output_map` was read backwards; a `fail_branch` target never
  ran; list items could not be read; ordering against a missing value raised.
- Mastra: a memory read returned nothing after a write. Mastra and Microsoft: `conditional` edges; ids such as `a-b` and
  `a_b` collided. Microsoft: `agent_debate` failed on current semantic-kernel.
- CrewAI: `condition`, `transform`, `memory_read` and `memory_write` were only sentences given to a model; tasks were
  missing from some crews and `fn_ref` ran twice; keyword ids and some tool schemas did not parse.

- Harness nodes failed in LangGraph and Microsoft, and several did not do what they say. A `state_schema` type list was
  refused (LangGraph). Microsoft did not follow condition branches longer than one step.
- Mastra lost the state after a mapping transform or a human step, ran every matching condition branch, and did not
  follow longer branches; a mapping's `from` was written into the code as it stood.
- Mastra: loops were not carried out, a failed workflow was reported as done, a resumed run answered in another shape,
  and an output key that is not a name did not parse. Microsoft: pauses shared answers or repeated for ever,
  `fail_branch` did not run its target, and parallel branches lost steps. CrewAI: loops, `subgraph` and `agent_debate`
  were not carried out. LangGraph: a pause needed a checkpoint setting, runs shared harness state, and a BLOCKED control
  state did not stop the flow.
- Microsoft and CrewAI: runs of a loaded module shared harness state. Microsoft, CrewAI and Mastra: a BLOCKED control
  state did not stop the flow, and CrewAI only asked a model to act out the `control_state` node.

Open:

- `subgraph` is a stub in Mastra and Microsoft. CrewAI needs the child's export in `_subflows` (the API fills it).
- CrewAI harness flows with `fn_ref` transforms carry out neither `subgraph`, `agent_debate` nor loops. A loop closed
  only by plain edges, with no condition or code step, runs once without a warning.
- CrewAI loops use private `Crew` methods, tested on crewai 1.15.8 only.
- Microsoft: resume runs the flow again from the start, so steps before a pause repeat; approval is asked once per agent
  run, not before each tool call.
- Mastra: there is no harness. A `control_state` node resolves nothing; the flow stops only when its own state holds
  `control_state: 'BLOCKED'`, which something in the flow (an input, a mapping, a function) has to write.
- CrewAI: of the harness nodes only `control_state` is carried out; the others are tasks for a model. A flow can so
  become BLOCKED only through a `world_model_state` input or code that changes `harness_state()`.
- CrewAI: a `hitl_breakpoint` asks a model before it asks the person, so a BLOCKED run halts instead of pausing.
- CrewAI: two kickoffs of one loaded module at once still share the crew, its tasks and the flow state.
- LangGraph and Microsoft: a harness node that calls a model (`update_world_model` with `infer_beliefs`) does not pass
  the action gate.
- LangGraph: in an exported module, a flow whose only pause is inside a subflow needs `checkpoint.enabled` to resume.
  An `agent_role` without `config.output_field` loses its result.
- A paused run does not survive a restart of the process that holds it.
- `max_rounds` of `agent_debate` counts turns in CrewAI and Microsoft, full rounds in LangGraph and Mastra.

`output_map` of a `tool_invoke` or `subgraph` node is {field of the result: state key}, in the compilers and in
`@buildaharness/runtime` (which read it the other way round until 2026-11-29: a flow written for it needs its entries
swapped). `transform` is different: {state key: source path}.

## registered_node

Code nodes are exported as calls to the node service (`packages/node-service/README.md`); all four targets, Mastra
included, since the node package is not published. Model nodes and nodes that declare a target `missing` are refused.

## harnessNodes: 'service' (LangGraph, CrewAI, Microsoft Agent Framework)

Harness canvas nodes are written for the node service, the only mode since 2026-12-10 (local mode, which wrote Python that
imported `harness.*`, was retired; the TypeScript library's default changed from `local` to `service` with it). The option
`harnessNodes` on `compileLangGraph`, `compileCrewAI`, `compileMaf`, `compileSpec` and `generateCode` (`harness_nodes` in
the command-line request) is kept with one value, `'service'`, so that callers that name it do not break; `'local'` is
refused with a message that says it was retired. A harness canvas node is one call to the node service
(`POST /v1/harness/node`) and the action gate is `POST /v1/harness/action-gate` (`docs/node-service-harness-api.md`); no
`harness` package is imported by the generated code. The Python side is
`packages/compiler/python/buildaharness_harness_client.py` (standard library only; the endpoint and secret are
`NODE_SERVICE_URL` and `NODE_SERVICE_SECRET`; `HARNESS_RUN_ID` names the run). It is copied beside `buildaharness_nodes.py`
by `--bundle`. Code from this compiler for a flow with harness nodes therefore needs the client module and those two
variables where it runs.

- Run id: LangGraph keeps it in the flow state (`_harness_run`); CrewAI and MAF make one per run of the flow. Setting
  `HARNESS_RUN_ID` pins it, which is how a resume finds its run.
- The observations reducer: LangGraph `appends_observations: true`, CrewAI and MAF `false`.
- A `halt` reply raises `harness.escalation.EscalationHalt(SurfaceBlocker(...))` (the client's own classes of the same
  names when the `harness` package is not importable); every non-200 and every transport error raises
  `HarnessServiceError`.
- The process helpers (`list_processes`, `load_process`, `get_current_step`, `complete_step`) and `harness_state` (a
  read-only snapshot) are served; the generated module exports them as the client's functions, and a fn_ref or local
  tool_ref `harness.process_tools:<function>` is compiled to `buildaharness_harness_client:<function>`. Refused at compile
  time: a harness node whose `harness_meta.input_key` is not a string. Mastra refuses the option.
- CrewAI runs only the `control_state` node as Python (its other harness nodes are tasks for a model), so only that node
  and the action gate change there.
- Goldens: the per-flow files in `fixtures/golden/<runtime>/` (the `harness-*` flows) and
  `fixtures/golden/harness-nodes-service.json` (`UPDATE_GOLDEN=1` rewrites the latter); proof:
  `adapter/tests/test_harness_service_mode.py` against a real service process (the comparison with the Python capture is frozen in the fixture; the Python harness is deleted).
