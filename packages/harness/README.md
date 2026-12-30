# @buildaharness/harness

TypeScript implementation of the 11-layer harness — World Model, Evidence,
Hypothesis, Contradiction, Diagnostics, Control State, Planning, Execution,
Verification, Recovery, Reviewer Pass — a governance and reliability control
plane around an autonomous agent: the agent proposes, the harness decides
what's allowed to happen next, evidence decides whether the result is
accepted (see ADR-003, harness consolidation, for the 5-primitive
model every layer here implements). Its pure-data constants (thresholds, the
recovery-dependency table, `LAYER_TIER`) are generated from `spec/harness-core.json`
(see "Shared constants" below). It is a real, resumable execution engine, not just
a set of types.

This package has **zero runtime/browser dependencies** (only `zod`). It runs
anywhere JS runs — browser, Node, edge — and knows nothing about storage;
persistence is left entirely to the caller (see `@buildaharness/runtime` for
IndexedDB/Dexie-backed implementations).

```bash
npm install @buildaharness/harness
```

[Developer guide](https://buildaharness.com/build) · [Source](https://github.com/3IVIS/buildaharness). For approval, undo and
spending caps without the full control loop, start with [`@buildaharness/runtime`](https://www.npmjs.com/package/@buildaharness/runtime).
Public alpha.

## Running a harness

```ts
import { HarnessRuntime } from '@buildaharness/harness'

const runtime = new HarnessRuntime()

// runMyTool stands for your own tool.
const outcome = await runtime.run(
  'Fix the failing test',
  ['tests pass'],
  {
    initialTasks: [{
      id: 'fix-test',
      description: 'Fix the failing test',
      status: 'PENDING',
      risk_level: 'MEDIUM',
      depends_on: [],
      parallel_write_domains: [],
      abstraction_level: 1,
      assigned_strategy: null,
    }],
    max_steps: 20,
    toolExecutors: { default: () => runMyTool() },
  },
)

if (outcome.status === 'complete') {
  console.log(outcome.result.finalResult, outcome.result.stepsUsed)
}
```

A run either resolves `{ status: 'complete', result: HarnessRunResult }`, or
throws `EscalationHalt` when the control-state resolver halts for human input
(budget exhausted, cannot-make-progress, a review failure, etc.) — catch it
and inspect `err.blocker`.

## Pausing and resuming a run

`run()`/`resume()` are async and internally drive a generator that yields a
serializable `HarnessCheckpoint` after every main-loop iteration that makes
task progress. Use `onCheckpoint` to persist checkpoints as they happen, and
`shouldPause` to stop the run early instead of running to completion:

```ts
import { HarnessRuntime, type HarnessCheckpoint } from '@buildaharness/harness'

const runtime = new HarnessRuntime()
let lastCheckpoint: HarnessCheckpoint | undefined

const outcome = await runtime.run(objective, successCriteria, {
  initialTasks,
  runId: 'my-run-id',              // used to key persisted checkpoints; auto-generated if omitted
  onCheckpoint: (checkpoint) => { lastCheckpoint = checkpoint },
  shouldPause: (checkpoint) => checkpoint.progress.stepsUsed >= 3, // stop after 3 steps
})

if (outcome.status === 'paused') {
  // Persist outcome.checkpoint (it's plain JSON — JSON.stringify/parse round-trips it)
  // and continue it later, even in a different process:
  const resumed = await runtime.resume(outcome.checkpoint, {
    toolExecutors: { default: () => runMyTool() }, // live objects aren't serialized — re-supply them
  })
}
```

Live objects — `experienceStore`, `updateChannel`, `toolExecutors` — are never
part of a checkpoint. Re-supply them to `resume()`.

`saveHarnessCheckpoint`/`loadHarnessCheckpoint`/`deleteHarnessCheckpoint` persist
a checkpoint by `runId` against any object shaped like `{ get, set, delete }`
(a `CheckpointStore`) — `@buildaharness/runtime`'s `InMemoryAdapter` and
`IndexedDBAdapter` both satisfy this without any adapter code:

```ts
import { saveHarnessCheckpoint, loadHarnessCheckpoint } from '@buildaharness/harness'
import { IndexedDBAdapter } from '@buildaharness/runtime'

const store = new IndexedDBAdapter({ namespace: 'my-app-checkpoints' })
await saveHarnessCheckpoint(store, outcome.checkpoint)
const reloaded = await loadHarnessCheckpoint(store, 'my-run-id')
```

## Suspend point: propose → gate → execute

`driveMainLoop` has a second, earlier pause point in addition to the
end-of-iteration checkpoint above: it yields immediately after
`action_gate` produces a decision (`PASS` / `BLOCK` / `ESCALATE`) but
*before* `execute()` runs, stashing the proposal as `ctx.pendingProposal`
(`{ taskId, gateResult, shouldGatherEvidence }`) on the checkpoint's
`HarnessRunProgressData`. This lets a caller inject a real approval step —
"the LLM proposed this action, a human/policy layer needs to approve it" —
between the harness deciding what it wants to do and actually doing it,
instead of only being able to observe an action after it already ran.

A `shouldPause` callback that wants to stop here specifically (rather than
at the default post-execution checkpoint) can key off the last pushed node
being `'action_gate'`. Nothing stops on this point by default — supplying
no `shouldPause` reproduces the pre-existing end-to-end run behavior
unchanged. On resume, if `ctx.pendingProposal` is present, `driveMainLoop`
re-derives the same task/decision from the stored data instead of
re-running task selection, risk estimation, and VOI evaluation a second
time (which would double-count `stepsUsed` and re-mutate diagnostics).

**Known scope boundary:** resuming after a real process restart (not just
an in-memory pause) loses `select_task`'s opportunistic concurrent-task
parallel-execution candidate — the resumed task executes serially. A
same-process pause/resume never hits this, since the concurrent-task
candidate only exists within the run that already selected it.


## Cross-run learning (ExperienceStore)

`ExperienceStore` (strategy weights, learned decompositions, verification
plans, recovery sequences) is a separate, fully synchronous interface — it's
called mid-loop by `HarnessRuntime`, so implementations can't do async I/O
inline. This package ships two:

- `InMemoryExperienceStore` — in-process, resets every run. The default.
- `UnavailableExperienceStore` — every method is a no-op; `available` is
  `false`. Used when no store is supplied — a run behaves identically to one
  with no learning layer at all.

For an implementation that survives a page reload, see `DexieExperienceStore`
in `@buildaharness/runtime`.

A store may also implement the optional `recordStrategyAttempt(key, success)`: the harness tells it one recovery attempt and its
outcome before the weight that follows. A store that keeps counts (the node service's Postgres store does) adds the attempt and
computes the rate as successes over attempts, and then ignores that `setStrategyWeight`; a store without the method only sees the
weight.

## No word-list checks

The harness holds no keyword, substring, regex or token-overlap check over natural-language text. The twelve it
once had (negation-pair and granularity contradiction detection, the review gate's negation and phrase checks, the
failure library's substring match, error-symptom phrases, criterion substring / proximity / scope, the caller-constraint
word match, and the preference and dedupe primitives) were off by default and were removed on 2026-12-10, together
with their `HARNESS_LEXICAL_*` switches. The decisions they made are made by the semantic hooks a host wires in
(`contradictionChecker`, `semanticChangeReviewer`, `semanticFailureMatcher`, `semanticCriterionCoverage`,
`semanticConstraintJudge`); with no hook there is no such check. Old `HARNESS_LEXICAL_*` variables are ignored.

## Harness canvas nodes (`canvas-nodes/`)

The 13 harness node types of the flow canvas (`gather_evidence`, `apply_tool_reliability`, `update_world_model`,
`world_model`, `hypothesis_set`, `control_state`, `task_graph_node`, `verification_gate`, `recovery_node`,
`evidence_store_node`, `experience_store_node`, `reviewer_pass`, `process_concept`) as TypeScript functions on a run's
harness state: `@buildaharness/node-service` serves them, and `@buildaharness/runtime` runs them with `harnessNodes: 'execute'`.

```ts
import { createCanvasRun, runCanvasNode, canvasActionGate } from '@buildaharness/harness'

const run = createCanvasRun('run-1')                    // one per run; the structures a flow's nodes share
const { flowStateUpdate } = await runCanvasNode('gather_evidence', run, { source_tool: 'grep' }, { tool_output: 'hit' })
const halt = canvasActionGate(run, 'call_model')        // null, or { reason: 'blocked_state', missing_info, current_task_summary }
```

`runCanvasNode(type, run, config, flowState, options)` does what the Python function the compiler once generated for that node did: it
seeds the world model from `flowState.world_model_state` on turn 2+, runs the node, applies the result to the run (the
resolved control state, a pending reviewer verdict, reopened tasks, the seeded process concept) and returns what the
node adds to the flow state. It throws where the Python code raises. The model call of
`integration_mode: 'infer_beliefs'` goes through `options.deps.complete`; without it no belief is inferred (what the
Python code does when the call fails). `CanvasRun` holds what the Python run state holds by attribute and
`HarnessRunState` lacks: the tool manifest, the pending reviewer verdict, the process concept id and an attached
experience store (none by default, as in Python).

The proof is `fixtures/canvas-nodes/`: 116 cases captured by running the Python text of each node (the compiler's former
local-mode `harness-nodes.ts` and `harness-wiring.ts`, deleted with local mode) on Python state; `canvas-nodes.test.ts` runs the TypeScript on the same
state and compares the result, the flow-state update, the values the node leaves in scope and every harness structure it
may change. The fixtures are FROZEN (2026-12-10: the Python code that captured them is deleted; see `fixtures/canvas-nodes/README.md`). Known differences: layer `detail` text of the verification gate (not compared), and
`float` values that are whole numbers print as integers when a dict or list tool output is turned into text.

## History: the Python harness

A Python implementation was the reference until 2026-12-10, when it was deleted with local mode.
`scripts/harness-conformance/check-goldens.mjs` still checks this package against its last output (frozen goldens).

State shapes round-trip through `toJSON()`/`fromJSON()` (all 13 structures). Storage is the host's: this package stays
storage-agnostic so it can run fully client-side, and pause/resume comes from the async-generator `HarnessRuntime`
described above.

**Shared constants.** `CRITICAL_THRESHOLD`/`CAUTION_THRESHOLD`, the recovery-dependency tables and `LAYER_TIER` are
generated from `spec/harness-core.json` by `spec/gen-harness-core.mjs` into `src/_core-generated.ts` (stamped "DO NOT
EDIT"); CI fails if it is stale. See ADR-004 (shared semantic core).

**Verification's validator-list model.** `verify.ts` is a typed list of validators, each in one of three epistemic tiers
from `LAYER_TIER`: `mechanical` (a real subprocess-backed check, such as syntax or unit tests), `environmental` (real
state inspection, such as consistency) or `model` (a model's judgement). A `model` result is never counted as independent
confirmation of a `mechanical` one: `VerificationResult.critical_failure_tiers` names which tiers contributed a FAIL, and
a structural check enforces that it is non-empty exactly when `has_critical_failure` is true.

## Release notes

**0.5.0** (zod 4): built on `zod` ^4.6.6, which fixes GHSA-mrhx-c7xc-m3w5. The exported schemas and types are zod 4 objects, so a zod 3 project cannot compose them, and the types need TypeScript 5.5 or newer.

**0.4.1**: adds `STALLED_RUN_REASON`, so a host can tell that a turn ended with the could-not-complete reply.

**0.4.0** (breaking; a 0.x minor, so `^0.3.x` ranges do not pick it up).

- Removed: the twelve word-list checks and their switch (`HARNESS_LEXICAL_MODE`). Exports gone: `setHarnessLexicalMode`,
  `resolveHarnessLexicalMode`, `resolveHarnessLexicalOff`, `harnessLexicalActive`, `HARNESS_LEXICAL_CHECKS`, `DEFAULT_HARNESS_LEXICAL_MODE`,
  `HarnessLexicalCheck`, `HarnessLexicalMode`, `containsCJK`, `tokenize`, `tokenCount`, `sharedTokens`, `jaccardSimilarity`, `splitClauses`,
  `checkAbstractionAlignment`, `AbstractionContext`, `updateSuccessCriteria`, `revalidateTaskGraph`, `OutputValidationOptions`,
  `makePreferenceExtractor`, `PreferenceSignal`, `ReliabilityLevel`, `makeMultiSourceReducer`, `BranchConfig`. The checks were off by default;
  anything that switched them on now gets only the structural and model-judged paths.
- Added: the harness canvas nodes and their run state (`runCanvasNode`, `canvasActionGate`, `createCanvasRun`, `serializeCanvasRun`, `deserializeCanvasRun`, ...),
  the process helpers (`listProcesses`, `loadProcess`, `getCurrentStep`, `completeStep`) and the optional `ExperienceStore.recordStrategyAttempt`.
  The harness state wire schema (`src/harness-state-wire.ts`, the format of a stored run that the node service serves) is not an export of the package:
  `packages/harness/scripts/gen-harness-state.mts` turns it into `adapter/harness_state_schema.json`.

## Package structure

| Path | Contents |
|---|---|
| `src/state/` | The 13 state structures (`WorldModel`, `TaskGraph`, `ControlState`, `Diagnostics`, `EvidenceStore`, `HypothesisSet`, `MemoryState`, `StrategyState`, `FailureDiagnostics`, `OutputContract`, `CallerState`, `ExperienceStore`, `Budget`) |
| `src/nodes/` | One file per harness node (`gather-evidence.ts`, `resolve-control-state.ts`, `execute.ts`, `verify.ts`, `reviewer-pass.ts`, etc.) |
| `src/harness-runtime.ts` | `HarnessRuntime` — the resumable main loop |
| `src/harness-checkpoint.ts` | `HarnessCheckpoint`/`CheckpointStore` types + save/load/delete helpers |
| `src/harness-run-state.ts` | `HarnessRunState` — serializes/deserializes all 13 structures together |
| `src/process-concept.ts`, `process-registry.ts` | Reusable task-graph seeding "process concepts" |
| `src/supervisor.ts`, `trajectory-digest.ts`, `investigation.ts` | Trajectory Supervisor: a stall-edge-only meta-controller, off unless `HARNESS_TRAJECTORY_SUPERVISOR` is truthy |
| `src/ask-question.ts` | Generic ask-question mechanism (raises `EscalationHalt` with the questions as the blocker) |
| `src/layer-policy*.ts`, `layer-budget.ts`, `layer-outcome.ts` | Per-layer policy, budget and outcome bookkeeping |

## Commands

```bash
npm run build --workspace=packages/harness
npm test --workspace=packages/harness
npm run typecheck --workspace=packages/harness
```
