# Changelog

All notable changes to the Build A Harness Flow Spec schema are documented here.

Format: [Semantic Versioning](https://semver.org). Schema changes in minor versions are always additive (new optional fields). Breaking changes require a major version bump and a migration note.

---

## [Unreleased]

### Added — the app design file (`@buildaharness/flow-spec/design`, `design.schema.json`)

- `<id>.app.json`: an app as data. It contains flows (FlowSpec, unchanged) and adds what a flow cannot say: actions,
  settings, folder and extractor ports, records, judgements, decisions that need a person's yes, hand-written steps.
  Every object is strict (an unknown key is an error). `validateDesign(raw, catalogue)` also checks references against
  the part descriptions and accepts only straight-line and if/else actions of shared parts. No change to FlowSpec.
- `custom_actions` (an action written by hand: name, description, `input`, `output`; the generator writes a stub that is never
  overwritten; exports refuse it) and, for the step config of a part's code template, the kinds `setting`, `text`,
  `list_field` and `group_field` and a list of `optional` keys (used by `parts.report_file`). Both additive.

### Added — loops, memory, plans, goals, turn and commands in the app design file (G, chat sections)

- Six optional top-level sections and one field. `tools.<name>.input` (what the model passes, scalar properties); `loops` (a tool-calling
  loop: `system`, `tools`, `max_steps`, `gate.control_state`, `guards.on_out_of_steps`, `pause.records`); `memory` (`store`, `write_mode`
  `auto|staged|user_only` default `staged`, `write_mode_feature`, `write_gate`, `budget_chars`, `audit_log`, `digest`, `reviewer`; the write
  gate and audit log default off, a digest or reviewer needs a feature that is off by default); `plans` (`store`, `feature`, `max_tasks`);
  `goals` (`store`, `feature`); `turn` (a map of turns: `classifier`, `audit`, ordered `stages` that `use` `classify`, `loop:<name>`, `memory`,
  `plans`, `goals`, `audit` or `app:<name>`, each with the `pauses` it may end the turn with); `commands` (`surfaces`, a command `table` with
  `both` or `<surface>-only` and a reason, `providers`, `first_run`, `consent`). The validator checks that every reference exists (tools,
  decisions, features, record stores that persist, loops), that an outward tool has a gate and a staged tool a pause store, that a feature is
  the right kind, and that the parts named are described. Exports refuse a design that uses any of them (the parts are `support: missing`). All
  additive: a design without them is unchanged and generates the same files. The generator writes `src/loops.ts`, `memory.ts`, `plans.ts`,
  `goals.ts`, `turn.ts`, `commands.ts` and a test for each.

### Added — `features` in the app design file (G1)

- Top-level `features`: a list of switches, modes (`choices`) and budgets (`min`, `max`, optionally `integer`), each with an `id`
  (kebab or identifier), `description`, `default` (a switch is off unless it says true), `who` (`user` or `operator`), and optionally
  `requires` (switches that must be on), `caution`, `locked` (always its default) and `env` (the operator's variable that pins it).
  Actions and custom actions may declare `needs_features`. The validator checks unique ids, defaults that fit the kind, no
  circle in `requires`, that referenced ids exist and are switches, that a locked feature has a default and no `env`, that an
  operator feature has an `env`, and that exports refuse a design with `features`. All additive: a design without them is unchanged,
  and the generator writes the same files for it. Part descriptions may carry a code template of `use: "wiring"`
  (`parts.features`, `wiring.features`).

### Added — `map_nodes`

- Runs a chain of registered nodes once for each item of a list: `over`, `steps` (each a node with `input_map` from
  `$.item`, `$.steps.<id>` or `$.state`), optional `concurrency`, and `output_key`, which receives one entry per item in
  order. A failing item is recorded and the others carry on. The browser runtime runs it; no export implements it yet.

### Added — `registered_node`

- One node type for every node of the node registry (`@buildaharness/nodes`): `node_id`, `node_version`, and optional
  `config`, `input_map`, `output_map`. A new registered node needs no schema change. The browser runtime runs it; no
  export implements it yet, so the support matrix says `missing` and every compiler refuses a flow that has one.

### Changed — one definition, two entry points (package 1.1.0, not yet published)

- The shapes are defined once in `define.ts`. `@buildaharness/flow-spec` stays the strict published contract;
  `@buildaharness/flow-spec/editor` is the lenient view the canvas apps and the client runtime use (it replaces their
  three hand-kept copies).
- Added to the published schema: `tool_invoke.fail_branch` and `verification_gate.harness_config.result_key` (both
  already read by the compilers).
- Editor view: now accepts `dapr` and `orleans` checkpoint backends, and keeps `runtime_hints.python_version`,
  `runtime_hints.node_version` and `harness_meta.process_concept_id` instead of silently dropping them.
- Fixed the package's ESM build, which held CommonJS code.

### Added — fields the adapter already reads but the schema didn't type

**`harness_meta.input_key: string`** (optional) — State key the LangGraph adapter reads as the turn input when no `tool_output` is present yet (`adapter/langgraph_adapter.py`); defaults to `"input"` when absent. Was already consumed by codegen and used by `coaching-agent-flow`, but missing from the schema, so any flow setting it failed `tsc` excess-property checks.

**`recovery_node`'s `harness_config.read_only: boolean`** (optional) — When `true`, the adapter skips writing the node's output back into state (monitor-only node). Same story as `input_key`: already read by `adapter/langgraph_adapter.py`, already set by `coaching-agent-flow`, not previously in the schema.

### Added — 13th harness node type stub the canonical schema was missing

**`process_concept` node type** — `ProcessConceptNode` / `ProcessConceptNodeConfig` (`harness_config: { concept_id: string, show_steps?: boolean, show_success_criteria?: boolean }`). This node type already had a working config schema in `src/spec/schema.ts`, partial adapter support (langgraph/crewai/mastra partial, MAF missing in `NODE_SUPPORT_MATRIX`), and was already counted in the "14 execution + 13 harness = 27 node types" figure published elsewhere — but was absent from `spec/schema.ts`, the documented canonical source of truth, so the canonical schema only actually specified 12 harness node types. `scripts/check-schema-sync.mjs` previously allowlisted this gap explicitly as tracked, known drift (`CANONICAL_ONLY_NODE_TYPES`); that allowlist entry has been removed now that canonical has it, so this exact class of drift fails the sync check instead of passing silently in the future.

### Added — other schema changes since 1.0.0 that were not logged

**`TransformNode.output_map`** (optional) — `mode: "mapping"` is now satisfied by either a non-empty `mapping` array or an `output_map` (node output field → state key). The validation message changed accordingly.

**`ReducerStrategy` `last_wins`** — New value alongside `replace | append | merge | custom`: explicit last-write-wins, semantically distinct from `replace`.

**Recovery strategy names** — `recovery_node`'s `harness_config.strategy_order_override` also accepts `REGROUND_TO_AGREEMENT`, `REFRAME_QUESTION`, `HOLD_SPACE` and `COMPRESS_STAGE` in addition to the six default strategies.

---

## [1.0.0] — 2026-06-03

### Added — Harness architecture support (Phase 0 foundation)

**`harness_meta` block (optional)** — New optional top-level field that marks a flow as harness-capable. Fields: `harness_version: string`, `phase: string`, `enabled: boolean` (default `false`). When `enabled` is `false`, the adapter rejects any harness node type with a clear error. Flows without this block are treated as `enabled: false`.

**12 harness node type stubs** (a 13th, `process_concept`, was added later — see Unreleased) — New node types accepted by the schema (all require `harness_meta.enabled: true`): `world_model`, `hypothesis_set`, `gather_evidence`, `apply_tool_reliability`, `update_world_model`, `control_state`, `task_graph_node`, `verification_gate`, `recovery_node`, `evidence_store_node`, `experience_store_node`, `reviewer_pass`. Each accepts an opaque `harness_config: object` at this stage; field shapes are added per-phase.

**`SpecVersion` accepts both `"0.2.0"` and `"1.0.0"`** — The `spec_version` field now accepts either string. Migration tool `scripts/migrate-v0.2-to-v1.0.mjs` converts existing flows.

### Migration

Use `node spec/scripts/migrate-v0.2-to-v1.0.mjs <input.json> [output.json]` to convert a v0.2.0 flow to v1.0.0. The migration adds `"spec_version": "1.0.0"` and an empty `harness_meta` block with `enabled: false`. All existing node types and fields are preserved unchanged.

## [0.2.0] — 2025-05-14 (updated 2026-05-16)

### Adapter contracts (ADR-001 — no schema version bump)

Codegen semantics formalised for four fields that were previously open RFC questions.
All items implemented as of project v0.8.0.
See ADR-001 (codegen field semantics) for full rationale.

- **`output_key`** — Direct state-dict write: node function returns `{output_key: result}`. If absent on `llm_call` or `hitl_breakpoint`, returns `{}`. Canvas warns when `llm_call` has neither `output_key` nor `structured_output`.
- **`query_expr` / `key_expr` / `value_expr`** — Bare JSONPath selectors (`$.state.key`), not mustache templates. Adapters implement a shared `resolve_expr(expr, state)` helper.
- **`context_from`** — CrewAI: maps to `Task.context=[...]` (RFC-1 resolved). LangGraph: dependency declaration only — generates a comment block since LG already shares full state. Mastra: step input mapping.
- **`memory_write.tier`** — CrewAI Crew-level construction hint: adapter scans all `memory_write` nodes for distinct tiers and adds the corresponding `XXXMemory()` instances to the `Crew()` constructor (RFC-2 resolved). Task-level tier targeting is not supported by the CrewAI API. Other adapters treat `tier` as a comment-only hint.

### Added

- `FailBranch` and `RetryConfig` schema types for error-handling branches on `llm_call` nodes
- `fail_branch` optional field on `LlmCallNode` (the schema does not define it on `ToolInvokeNode`)
- Canvas renders `fail_branch` as a red dashed `FailEdge` with "on fail" label
- CrewAI and Mastra adapters emit retry logic when `fail_branch` is configured

### Added (original release)

**`agents[]` registry** — Top-level array of named agent personas (`AgentDef`). Each entry declares `id`, `role`, `backstory`, `goal`, `tools`, `memory_config`, `max_iter`, `allow_delegation`. Referenced by `agent_role` and `agent_debate` nodes.

**`agent_role` node** — Executes an agent persona as a typed task. Key fields: `agent_ref`, `task_description`, `expected_output`, `output_field`.
- `memory_access: 'isolated' | 'shared'` (default `isolated`) — controls whether the agent shares a named memory store with the parent flow.
- `memory_store_id: string` — required when `memory_access` is `'shared'`; must reference a key in `memory_stores`.
- `tool_approval: 'auto' | 'human'` (default `auto`) — when `'human'`, the adapter synthesises an approval gate before each tool call, reusing the shared HITL checkpoint/resume mechanism.

**`agent_debate` node** — Multi-agent conversation loop. Fields: `agents[]`, `max_rounds`, `termination_condition`, `speaker_selection` (`auto | round_robin | custom`), `speaker_selection_fn_ref`, `allow_repeat_speaker`, `output_field`. Native in MS Agent Framework `GroupChat`/`AgentGroupChat`; synthesised in LangGraph, CrewAI, Mastra.

**`context_from` on `DirectEdge`** — Optional `context_from: string[]` field on direct edges. Node IDs whose outputs are injected as context into the target task. Maps to CrewAI `Task.context=`; other adapters inject as additional state fields or system prompt sections.

**`flow_config.process_type`** — `'sequential' | 'hierarchical' | 'consensual'`. Maps to CrewAI `Crew(process=...)`. Other adapters ignore.

**`flow_config.manager_agent_ref`** — Required when `process_type` is `'hierarchical'`. References an entry in `agents[]`.

**`flow_config.a2a_config`** — Declares the flow as an A2A-compatible agent. Fields: `enabled`, `agent_name`, `agent_description`, `version`, `capabilities`, `authentication`, `input_schema_ref`, `output_schema_ref`, `skills[]`. Adapter generates `/.well-known/agent.json` and `/tasks/send` endpoint.

**`RuntimeHints.compatible`** — New `compatible: AdapterName[]` array alongside existing `preferred_adapter`.

**`MemoryStoreDef.namespace`** — Optional partition key for vector stores (Q33). Must reference an environment variable if it contains sensitive routing information.

**`MemoryWriteNode.tier`** — Optional `'short' | 'long' | 'entity' | 'user'` tier hint for CrewAI's 4-tier memory model. Other adapters map to nearest equivalent.

**`RuntimeSupportOverride`** — Updated adapter enum: `semantic_kernel` renamed to `microsoft_agent_framework`; `crewai` added.

### Changed

**`ToolDef.mcp_server_url`** — Description updated: must always reference an environment variable, never a hardcoded URL (Q12).

### Adapters

Four runtimes targeted: `langgraph`, `crewai`, `mastra`, `microsoft_agent_framework`.

---

## [0.1.0] — Initial design

First version of the spec schema. Established:
- 12 node types: `input`, `output`, `llm_call`, `tool_invoke`, `condition`, `parallel_fork`, `parallel_join`, `hitl_breakpoint`, `memory_read`, `memory_write`, `subgraph`, `transform`
- `DirectEdge` and `ConditionalEdge`
- `StateSchema` with `reducer` annotations per field
- `MemoryStoreDef`, `ToolDef`, `ModelDefaults`
- `FlowConfig`: `checkpoint`, `streaming`, `telemetry`
- `RuntimeHints` with `preferred_adapter`
- `RuntimeSupportOverride` per node
- `position: {x, y}` on all nodes (canvas-only; adapters must ignore)
- Adapters: `langgraph`, `mastra`, `microsoft_agent_framework` (then called `semantic_kernel`)
