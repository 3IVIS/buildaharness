# Changelog

All notable changes to the Build A Harness Flow Spec schema are documented here.

Format: [Semantic Versioning](https://semver.org). Schema changes in minor versions are always additive (new optional fields). Breaking changes require a major version bump and a migration note.

---

## [Unreleased]

## [2.0.0] - 2026-12-30

### Changed — zod 4 (breaking for code that imports the schemas)

zod before 4.6.6 can be made to exhaust memory (GHSA-mrhx-c7xc-m3w5). The package now needs `zod ^4.6.6` as its peer, so **the next
release is a major one**: the exported schemas and types are zod 4 objects, and a zod 3 project cannot compose them.

- New export `@buildaharness/flow-spec/json-schema` (`toJsonSchema`): JSON Schema in the shape published here. `zod-to-json-schema`
  returns `{}` for a zod 4 schema, without an error.
- The published `schema.json` and `design.schema.json` mean what they meant; the order of their keys changed.
- A parsed flow is what it was: no default is filled into a field that is optional.
- Now refused: `Infinity`, integers beyond the safe range. Now trimmed: spaces around a URL (`mcp_server_url`, `homepage`). Now
  accepted where an object is expected and every field is optional: a `Date` (never from JSON).
- Refusal reasons are zod 4's words (`Invalid input: expected string, received undefined`). `validateDesign` still says `is required`
  and why a record key is refused.
- `parseFlowSpec` returns `ZodSafeParseResult<FlowSpec>`.

### Changed — app design file: two string fields are restricted (security)

- `texts.id_prefix`, `texts.suggestions.id_prefix` and `claims.id_prefix` must be letters, digits, `-` and `_`.
- `decisions.<name>.to_folder` may not hold quotes, backticks, backslashes, `$` or control characters.

Both reached generated TypeScript unescaped in `@buildaharness/app-generator` 0.2.0. A design that used other characters is now refused.
FlowSpec is unchanged.

### Added — the app design file

- `changes` (`noun`, `fields`, `operations`, `system`, `reading`): typed changes to records that a model proposes from a message, under chat
  modes, applied all or none with preview and undo. Exports refuse it. FlowSpec is unchanged.
- `scheduled_steps` (`noun`, `steps`, `max_failures?`, `keep_runs?`, `max_run_minutes?`): jobs of ordered steps made in the app and run on
  a schedule. No step sends to a named target. Exports refuse it. FlowSpec is unchanged.
- `work_plan` (`noun`, `system`, `reading`, `working_days?`, `holidays?`): a tree of items with dependencies and a schedule, with checked
  undoable changes (also proposed by a model), Markdown import and export, and CSV export. Exports refuse it. FlowSpec is unchanged.

---

## [1.3.0] — 2026-12-10

Everything new since the `v1.2.0` tag. All additive; FlowSpec is unchanged.

### Added — the app design file

- `record_ops` (`<name>: { description, fn, config?, args?, result? }`) and `app_modules` (`<name>: { path, exports }`): operations on a stored record as
  function references. `fn` is `{ part, export }` (an export the part's catalogue entry describes and its implementation exports) or `{ module, export }`
  (an export a module of `app_modules` declares); `config` is what the function is built from (`fn(config)`; `parts.article_ops` `declaredOp` takes the
  declared operation, with the new field source `{ unset: true }`); `args` (`string` with an optional `enum`, `number`, `boolean`, `string_list`; an
  argument after an optional one is optional) are what the method takes after the record id. The validator refuses an unknown part, an export the part
  does not describe, an unknown module or undeclared export, a builder that is not an operation, a declared operation that does not fit its arguments
  (kind, path, argument positions, the id as first argument, `result`), a module path that leaves the project and two modules with one path. The
  generator writes `src/record-ops.ts` (a typed table and `createAppRecordOps`). Optional and additive; exports refuse `app_modules` and a function of
  a module. Example: `packages/aielia/design/write-ops.app.json` (the eight declared Write article operations).

- `record_ops.<name>.context` (boolean, module functions only: the export is a factory of the context, `fn(context)` or `fn(config, context)`), and a module
  function without `args` brings its own argument and result types (`moduleOp` of `parts.article_ops`; the validator refuses `result` then). Optional and
  additive. The Write article service moved its 27 other get-compute-save operations onto this (`packages/aielia/src/writer/article-op-functions.ts`).

- `config.rules` (`[{ when, checks: [{ if?, missing, message }] }]`): the combinations of settings that cannot work, as data over `parts.setting_rules` (`when` and `if` test a setting as set, one of a list, or an exact value; `{key}` in a message is that setting's value; the first message in order wins). The generator writes them into `src/settings.ts`. Optional and additive; exports refuse it with `config`.

- `custom_actions.<name>.fn` (`{ module, export }`) and `custom_actions.<name>.effect` (`none | read | reversible | irreversible`, default `irreversible`): the action's
  body is a function of an `app_modules` entry, `(input) => output` (sync or async), over the declared `input` and `output`. The validator refuses an unknown
  module or undeclared export, `fn` with `body`, and `effect` without `fn`. The generator calls the function from the action and writes a stub of the module
  (yours, never overwritten) when it calls one. Exports now carry a custom action with `fn` as one code step and copy its module (the exporter is given the
  source); they still refuse a custom action without `fn`, a generated `body`, and an `app_modules` entry that no `fn` calls. Optional and additive.

- `record_ops.<name>.cases` (`[{ name, record, args?, result?, saved?, error? }]`): declared cases of an operation, in the record's stored form. The
  generator writes `test/record-ops.test.ts` from them (each case run over an in-memory record store with the clock at 2026-01-01T00:00:00.000Z; `saved`
  is the record kept afterwards, `null` for nothing saved; `error` a refusal) and, for every operation, a check that a missing record is refused and
  nothing is saved. The validator refuses arguments that do not fit the declared ones (count, kind, enum) and a refusal that also names `result` or
  `saved`. Optional and additive; exports ignore it.

- The support matrix (`support.json`) lists the new parts, all `missing` in the four frameworks (`parts.chat_staged_actions`, `chat_staged_apply`,
  `chat_undo_log`, `chat_action_tools`, `shell_output_reply`, `tool_server_support`, `article_judges`, `setting_rules`) and no longer lists the word-list
  parts that left `@buildaharness/runtime` 0.5.0 (`pattern_tables`, `pattern_risk_judge`, `family_switches`, `turn_interpreter_support`).

---

## [1.2.0] — 2026-12-04

### Added — the app design file (`@buildaharness/flow-spec/design`, `design.schema.json`)

- `turn.*.steering` (`{ note, goal_identity? }`): messages sent while a turn runs are accepted at once and judged when the harness polls (the shared
  scope and urgency judgement and the goal steering of `parts.goal_tree`; a cancel tells the harness), and `goal_identity` finds the goal a message
  belongs to (a goal whose tasks all finished is done). `turn.*.grounding` (`{ feature? }`) with a stage `grounding`: the reply compared with what the
  tools returned (`parts.reply_grounding`, one model call, not a harness layer). `turn.*.classifier.fact_evidence` (the person's own words and the
  redacted text of a fact, kept with it; `fact_keys` already carried the key). `harness.recovery` (`status` and `clear` of the run a crash left behind,
  `onDiscarded`; the resume attempts and their cap of 2 are `parts.harness_turn`'s). `decisions.<name>.result` on the write, shell and email decisions
  (the words the model reads after an approval: line count without the final newline, the command's status line with its duration, no-output words, the
  untrusted wrap and the app's injection check, the email line). All optional and additive: a design without them generates the same files as before;
  exports refuse them with their sections.

- `judges` (`<name>: { system, marker, input, untrusted_input?, answer, verdict, fail_safe, skip?, max_tokens?, temperature?, used_by }`): fixed questions
  put to a model over `parts.judge`, with the data form of `read` (the answer's fields, each checked for its kind; the whole answer or one field is the
  verdict), the stated fail-safe verdict (`open` or `closed`, never defaulted), a `skip` for a blank text, and the `app:` turn stages that call each
  (`used_by`). The validator refuses a marker not in the prompt, a fail-safe or skip verdict of the wrong shape, an untrusted or skipped input that is not
  text, a stage that does not exist or is built in, and a design with no `model`. The generator writes `src/judges.ts` and `test/judges.test.ts`. Optional and
  additive; exports refuse it.

- `transcript` (`{ store, backfill? }`): the conversation kept per session with a searchable index of its messages (`transcript-msg:<session>:<n>`,
  the layout Aielia writes) and a `history` port for the turn's guard (`parts.transcript_index`); `memory.digest.session_edge` / `flush` (the digest
  at the end of a conversation, and the flush of what a fold is about to drop, through the write route with the gate forced on); `memory.reviewer.staging`
  (the shared reviewer over the memory, staged by default); `turn.*.guard.history.summarizer` (`model`: the shared model summariser), `guard.history.flush`
  and `guard.review`. All optional and additive: a design without them generates the same files as before; exports refuse `transcript`.

- `chat_app` (`{ turn, workspace_setting? }`): the chat entry point written over the design's turn, loops and memory (`ask`, answers to held
  calls, facts waiting for a yes, the command line for them, a stub for the tool bodies); and `memory.feature`, a switch that turns the whole
  memory on. Both optional and additive; exports refuse `chat_app`. A design with a tool whose `enabled_by` feature is off now has the call to it
  refused by the generated loop (it was held for approval).

- `custom_actions` (an action written by hand: name, description, `input`, `output`; the generator writes a stub that is never
  overwritten; exports refuse it) and, for the step config of a part's code template, the kinds `setting`, `text`,
  `list_field` and `group_field` and a list of `optional` keys (used by `parts.report_file`). Both additive.

### Added — mail keys in the app design file (Email proof, waves 6 to 9)

- Mailbox port (`kind: mailbox`): `route`, `read_setting`, `exclude_folders`, `exclude_senders`, `folder`, `window_days`, `maxThreads`; since wave 8
  `all_folders_except` (`sent|drafts|trash|junk`: read every folder but those kinds, a thread once; not with `folder`); wave 9 `list_withheld`
  (list the threads the privacy gate withholds too; for a judgement with `chunk_before_render`).
- Mail decisions (`operation: send|organise|junk_move|restore`, part `parts.mail_send` or `parts.mail_change`): `port`, `send_setting`
  (must default off), `delay_seconds`, `ceiling` (1 to 200), `irreversible`; wave 8 `organise.apply_without_asking: {feature}` (one change applies at
  once, logged and restorable; bulk still asks), `restore.of` as a list (one restore for several decisions), `restore.undo: immediate`
  (put back at once), `restore.change_log: exposed` (the app gives `changeLog()` to its host). The runtime follows since wave 9
  (`exceptKinds`, `immediateRestore`, `applyWithoutAsking`, `changes()`, `logStore`).
- Judgement over a mailbox: wave 8 `own_untrusted_notice`, `record_fields` (`{clock: true}` or `{value}`), `normalise` (`iso_instant`), `pin`
  `{field, equals}`, a nested flat object in the entry (`waitingOn`); wave 9 `chunk_before_render` (cut the listing into batches, then drop withheld
  threads: Aielia's 16 + 4). Model: `cap: optional` (no default; wave 8).
- Exports refuse every one of the new keys (`all_folders_except`, `list_withheld`, `apply_without_asking`, restore `undo`/`change_log`,
  `own_untrusted_notice`, `record_fields`, `normalise`, `pin`, `chunk_before_render`, an optional cap). All additive: a design without them
  generates the same files.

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

### Added — texts, claims, config, harness and the rest of the design keys since 1.1.0 (waves 10 to 20)

Every new key is optional and additive: a 1.1.0 design validates and generates the same files. Exports refuse each of them unless said otherwise.

- New top-level sections: `config` (the typed settings table with its views, `positive_keys`, and `layers`, the reasoning layers one row each);
  `harness` (`description`, `checkpoint`, `max_steps`, `recovery`, `layers`: the layers and the checkpoint a turn runs through); `texts` (a store
  of texts with suggestions, comments and saved versions: `store`, `noun`, `unreadable`, `id_prefix`, `stored_at`, `format`, `files`, `passages`,
  `keys`, `sections`, `follow`, `comments`, `id_migrations`, `suggestions`, `snapshots`, `queue`, `feature_keys`, `read_tools`, `name`, `versions`,
  `seed_versions`, `schema`); `claims` (claims of a text with the passage each cites, checked by a judge: `list`, `text_field`, `passage_field`,
  `id_prefix`, `judge`, `verdict_field`, `supported`, `reason_field`, `unchecked`); `ask_and_apply` (a tool through which the model proposes an
  edit that a yes applies: `tool`, `by`, `system`, `waits`, `applied`); and, from earlier in this entry, `features`, `tools`, `loops`, `memory`,
  `transcript`, `plans`, `goals`, `turn`, `commands`, `chat_app`, `judges`, `custom_actions`.
- `identity`: `homepage`, `legacy`. `model.cap` (`optional`).
- `settings.<name>`: `env_exact`, `build_env`, `build_env_display_only`, `read_only`, `choices_error`, `hooks` (the last of these generate
  `src/setting-hooks.ts`); all need `config`.
- `tools.<name>`: `description`, `effect`, `harness_class`, `output` (`untrusted`), `enabled_by`, `stage`, `use`, `folder` (a folder-listing body the
  generator writes), `input`, `strict_input`.
- `memory`: `feature`, `record`, `project_scope`, `supersession` (with the keys listed above); `turn`: `description`, `classifier`, `audit`, `gate`,
  `system_blocks`, `guard`, `steering`, `grounding`, `stages`; `commands`: `surfaces`, `table`, `providers`, `first_run`, `consent`, `cli_help`
  (`table` or `invocation`); `chat_app.gates`; `plans.max_tasks`; `custom_actions.<name>`: `stop`, `body` (over `texts` and `claims`).
- Judgements over a mailbox: `thread_view` (what a model sees of a thread), `junk` (the junk pipeline, `parts.mail_junk`), `entry` (nested lists and
  length limits); `record_fields`, `normalise`, `pin`, `own_untrusted_notice`, `chunk_before_render`.
- Decisions: `file_property`, `to_folder` (a held file move that never overwrites), `pending_dir`, `undo_dir`, `preview` (`diff` or `content`), `result`,
  `hook` (the function the app supplies to send mail), plus the mail keys above (`send_setting`, `delay_seconds`, `ceiling`, `undo`, `change_log`,
  `apply_without_asking`).
- Mailbox ports: `route`, `read_setting`, `exclude_folders`, `exclude_senders`, `folder`, `window_days`, `maxThreads`, `all_folders_except`,
  `list_withheld`. Actions: `needs_features`.
- `design.schema.json` is regenerated from these (`node scripts/gen-design-schema.mjs`); `design-validate.ts` checks the references of every one.
- No change to FlowSpec (`schema.json`) and no removed or renamed key.

---

## [1.1.0] — 2026-12-02

### Added — the app design file (`@buildaharness/flow-spec/design`, `design.schema.json`)

- `<id>.app.json`: an app as data. It contains flows (FlowSpec, unchanged) and adds what a flow cannot say: actions,
  settings, folder and extractor ports, records, judgements, decisions that need a person's yes, hand-written steps.
  Every object is strict (an unknown key is an error). `validateDesign(raw, catalogue)` also checks references against
  the part descriptions and accepts only straight-line and if/else actions of shared parts. No change to FlowSpec.

### Added — `map_nodes`

- Runs a chain of registered nodes once for each item of a list: `over`, `steps` (each a node with `input_map` from
  `$.item`, `$.steps.<id>` or `$.state`), optional `concurrency`, and `output_key`, which receives one entry per item in
  order. A failing item is recorded and the others carry on. The browser runtime runs it; no export implements it yet.

### Added — `registered_node`

- One node type for every node of the node registry (`@buildaharness/nodes`): `node_id`, `node_version`, and optional
  `config`, `input_map`, `output_map`. A new registered node needs no schema change. The browser runtime runs it; no
  export implements it yet, so the support matrix says `missing` and every compiler refuses a flow that has one.

### Changed — one definition, two entry points (package 1.1.0)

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
